package com.clinic.service;

import com.clinic.mapper.ClinicSlotMapper;
import com.clinic.mapper.NotificationMapper;
import com.clinic.model.SlotPeriod;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.SQLException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.util.List;

@Service
public class NotificationService {
    private static final Logger log = LoggerFactory.getLogger(NotificationService.class);
    private final NotificationMapper events;
    private final ClinicSlotMapper slots;
    private final ReminderService reminders;
    private final Clock clock;
    private final TransactionTemplate tx;

    public NotificationService(NotificationMapper events, Clock clock, PlatformTransactionManager manager,
                               ClinicSlotMapper slots, ReminderService reminders) {
        this.slots = slots;
        this.reminders = reminders;
        this.events = events;
        this.clock = clock;
        this.tx = new TransactionTemplate(manager);
    }

    public record Letter(long id, String event, long appointmentId, String content, OffsetDateTime sentAt) {}

    public List<Letter> inbox(long owner) {
        return events.inbox(owner).stream().map(m -> new Letter(m.id(), m.event(), m.appointmentId(),
                m.content(), m.sentAt().atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime())).toList();
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
    }

    // 每个事件独立提交。进程退出时未提交的信件回滚，行锁随连接释放。
    @Scheduled(fixedDelayString = "${CLINIC_NOTIFY_DELAY_MS:2000}", initialDelayString = "${CLINIC_NOTIFY_INITIAL_MS:0}")
    public void sendDue() {
        var scannedAt = now();
        for (var job : events.due(scannedAt)) {
            try {
                tx.executeWithoutResult(status -> {
                    boolean reminder = "VISIT_REMINDER".equals(job.event());
                    boolean offer = "WAITLIST_OFFER".equals(job.event());
                    if (reminder || offer) {
                        var locked = slots.lockById(job.slotId());
                        if (reminder && locked == null) return;
                    }
                    if (events.claim(job.id(), job.attempts(), offer ? now() : scannedAt) == null) return;
                    var at = now();
                    if (reminder && !reminders.prepare(job.id(), slots.findById(job.slotId()), at)) return;
                    if (offer && !prepareOffer(job, at)) return;
                    if (events.deliver(job.id(), at) != 1 || events.sent(job.id()) != 1) {
                        throw new IllegalStateException("站内信写入行数异常");
                    }
                });
            } catch (RuntimeException failure) {
                // 原事务已回滚。按尝试次数更新，不能覆盖其他实例已成功的投递。
                String reason = "站内信写入失败";
                for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
                    if (cause instanceof SQLException sql) {
                        reason += "（MySQL " + sql.getErrorCode() + "）";
                        break;
                    }
                }
                log.warn("{} 事件 {} 投递失败", job.event(), job.id(), failure);
                var retry = now().plusMinutes(5);
                events.failed(job.id(), job.attempts(), reason, retry);
            }
        }
    }

    // 已依次领取排班和事件行锁，读取该预留的当前资格。
    private boolean prepareOffer(NotificationMapper.Job job, LocalDateTime at) {
        if (events.delivered(job.id())) {
            if (events.sent(job.id()) != 1) throw new IllegalStateException("候补通知补记行数异常");
            return false;
        }
        String reason = offerSkipReason(job, at);
        if (reason == null) return true;
        if (events.skipOffer(job.id(), reason) != 1) throw new IllegalStateException("候补通知跳过行数异常");
        return false;
    }

    private String offerSkipReason(NotificationMapper.Job job, LocalDateTime at) {
        var slot = slots.findById(job.slotId());
        var offer = events.offer(job.id(), job.slotId());
        if (slot == null || offer == null || !offer.matches()) {
            log.warn("候补预留通知事件 {} 关联不符", job.id());
            return "候补预留关联不符";
        }
        if ("SUSPENDED".equals(slot.status())) return "排班已停诊";
        if (!at.isBefore(slot.startsAt().toLocalDateTime())) return "排班已开诊";
        if (!"OPEN".equals(slot.status()) || slots.closed(slot.id())) return "排班已关闭";
        return switch (offer.appointmentStatus()) {
            case "BOOKED", "SEEN" -> "预约已确认";
            case "CANCELLED" -> "预约已取消";
            case "EXPIRED" -> "预约已过期";
            case "PENDING" -> {
                if (!"OFFERED".equals(offer.waitlistStatus()) || offer.expiresAt() == null) {
                    log.warn("候补预留通知事件 {} 状态或截止时间异常", job.id());
                    yield "候补预留关联不符";
                }
                yield at.isBefore(offer.expiresAt()) ? null : "预留已到期";
            }
            default -> "预约已失效";
        };
    }
}

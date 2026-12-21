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

    // 一次只锁一个事件。进程退出时未提交的信件回滚，行锁随连接释放，无需清理领取标记。
    @Scheduled(fixedDelayString = "${CLINIC_NOTIFY_DELAY_MS:2000}", initialDelayString = "${CLINIC_NOTIFY_INITIAL_MS:0}")
    public void sendDue() {
        var now = LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
        for (var job : events.due(now)) {
            try {
                tx.executeWithoutResult(status -> {
                    boolean reminder = "VISIT_REMINDER".equals(job.event());
                    if (reminder && slots.lockById(job.slotId()) == null) return;
                    if (events.claim(job.id(), job.attempts(), now) == null) return;
                    var at = LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
                    if (reminder && !reminders.prepare(job.id(), slots.findById(job.slotId()), at)) return;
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
                var retry = LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE).plusMinutes(5);
                events.failed(job.id(), job.attempts(), reason, retry);
            }
        }
    }
}

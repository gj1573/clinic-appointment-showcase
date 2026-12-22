package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.mapper.ClinicSlotMapper;
import com.clinic.mapper.NotificationMapper;
import com.clinic.mapper.SuspensionMapper;
import com.clinic.mapper.WaitlistMapper;
import com.clinic.model.ClinicSlot;
import com.clinic.model.SlotPeriod;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;

@Service
public class SuspensionService {
    private final ClinicSlotMapper slots;
    private final SuspensionMapper suspensions;
    private final NotificationMapper events;
    private final WaitlistMapper waitlist;
    private final Clock clock;

    public SuspensionService(ClinicSlotMapper slots, SuspensionMapper suspensions, NotificationMapper events,
                             Clock clock, WaitlistMapper waitlist) {
        this.waitlist = waitlist;
        this.slots = slots;
        this.suspensions = suspensions;
        this.events = events;
        this.clock = clock;
    }

    public record Summary(long slotId, String status, boolean canSuspend, int affected, int unconfirmed, int cancelled,
                          int sent, int pending, int failed, String failureReason,
                          String reason, Long suspendedBy, OffsetDateTime suspendedAt) {}

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Summary summary(long id) {
        var slot = require(id, false);
        boolean open = "OPEN".equals(slot.status());
        var instant = clock.instant();
        var audit = suspensions.audit(id, LocalDateTime.ofInstant(instant, SlotPeriod.HOSPITAL_ZONE));
        var counts = events.counts(id);
        return new Summary(id, slot.status(), slot.openBeforeStart(instant) && !slots.closed(id),
                open ? audit.booked() + audit.unconfirmed() : audit.cancelled(), audit.unconfirmed(), audit.cancelled(),
                counts.sent(), counts.pending(), counts.failed(), counts.failureReason(),
                audit.reason(), audit.admin(), audit.time() == null ? null :
                audit.time().atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime());
    }

    @Transactional
    public Summary suspend(long id, long admin, String raw) {
        String reason = raw == null ? "" : raw.strip();
        if (reason.isEmpty() || reason.length() > 500) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "请填写 1–500 字的停诊原因");
        }
        var slot = require(id, true);
        if ("SUSPENDED".equals(slot.status())) return summary(id);
        var instant = clock.instant();
        var now = LocalDateTime.ofInstant(instant, SlotPeriod.HOSPITAL_ZONE);
        if (!slot.openBeforeStart(instant) || slots.closed(id)) {
            throw new ApiException(HttpStatus.CONFLICT, "已开诊，无法整场停诊");
        }
        if (suspensions.suspend(id, admin, reason, now) != 1) {
            throw new ApiException(HttpStatus.CONFLICT, "排班状态已变化，请刷新");
        }
        int expired = suspensions.expire(id, now);
        int changed = suspensions.cancel(id, reason, now);
        waitlist.suspend(id);
        int released = expired + changed;
        // 如时钟回拨前已有接诊或签到，拒绝整场操作，避免只停掉部分预约。
        if (released != slot.capacity() - slot.remaining()) {
            throw new ApiException(HttpStatus.CONFLICT, "排班占号与可取消预约不符，请核对");
        }
        if ((released > 0 && suspensions.restore(id, released) != 1)
                || (changed > 0 && suspensions.enqueue(id) != changed)) {
            throw new IllegalStateException("停诊回补或通知数量异常 " + id);
        }
        return summary(id);
    }

    @Transactional
    public int retry(long id) {
        if (!"SUSPENDED".equals(require(id, true).status())) {
            throw new ApiException(HttpStatus.CONFLICT, "排班尚未停诊");
        }
        return events.retry(id, LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE));
    }

    private ClinicSlot require(long id, boolean lock) {
        if (id <= 0) throw new ApiException(HttpStatus.BAD_REQUEST, "排班 ID 须为正整数");
        var slot = lock && slots.lockById(id) == null ? null : slots.findById(id);
        if (slot == null) throw new ApiException(HttpStatus.NOT_FOUND, "排班不存在");
        return slot;
    }
}

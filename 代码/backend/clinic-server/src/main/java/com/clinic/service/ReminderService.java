package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.mapper.ClinicSlotMapper;
import com.clinic.mapper.NotificationMapper;
import com.clinic.mapper.ReminderMapper;
import com.clinic.model.ClinicSlot;
import com.clinic.model.SlotPeriod;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;

@Service
public class ReminderService {
    private static final Logger log = LoggerFactory.getLogger(ReminderService.class);
    private final ClinicSlotMapper slots;
    private final ReminderMapper reminders;
    private final NotificationMapper events;
    private final Clock clock;
    private final TransactionTemplate tx;
    private final int minutes;
    private final int size;

    public ReminderService(ClinicSlotMapper slots, ReminderMapper reminders, NotificationMapper events,
                           Clock clock, PlatformTransactionManager manager,
                           @Value("${CLINIC_REMINDER_MINUTES:30}") int minutes,
                           @Value("${CLINIC_REMINDER_BATCH_SIZE:50}") int size) {
        if (minutes < 0 || size < 1) throw new IllegalArgumentException("提醒窗口不能为负，扫描批量须为正数");
        this.slots = slots;
        this.reminders = reminders;
        this.events = events;
        this.clock = clock;
        this.tx = new TransactionTemplate(manager);
        this.minutes = minutes;
        this.size = size;
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
    }

    static boolean inWindow(LocalDateTime start, LocalDateTime now, int minutes) {
        return now.isBefore(start) && !now.isBefore(start.minusMinutes(minutes));
    }

    @Scheduled(fixedDelayString = "${CLINIC_REMINDER_DELAY_MS:10000}")
    public void scan() {
        if (minutes == 0) return;
        var at = now();
        long after = 0;
        while (true) {
            var rows = reminders.candidates(at, at.plusMinutes(minutes), SlotPeriod.AM.startTime(),
                    SlotPeriod.PM.startTime(), after, size);
            for (var row : rows) {
                after = row.id();
                try {
                    tx.executeWithoutResult(status -> {
                        var slot = require(row.slotId(), true);
                        var lockedAt = now();
                        if (!eligible(slot, lockedAt)) return;
                        String content = slot.date() + " " + slot.period().startTime() + " 开诊 · "
                                + slot.departmentName() + " " + slot.doctorName() + "。请查看预约详情，按时到院签到。";
                        reminders.enqueue(row, content, lockedAt);
                    });
                } catch (RuntimeException failure) {
                    log.error("预约 {} 生成提醒失败，下轮重试", row.id(), failure);
                }
            }
            if (rows.size() < size) return;
        }
    }

    private boolean eligible(ClinicSlot slot, LocalDateTime at) {
        return "OPEN".equals(slot.status()) && inWindow(slot.startsAt().toLocalDateTime(), at, minutes)
                && !slots.closed(slot.id());
    }

    // 调用方依次持有排班、事件行锁。已有信件只补记结果，不再次投递。
    boolean prepare(long id, ClinicSlot slot, LocalDateTime at) {
        if (events.delivered(id)) {
            events.sent(id);
            return false;
        }
        if (!eligible(slot, at)) reminders.skip(id, "排班已关闭或不在提醒窗口");
        else if (!reminders.booked(id)) reminders.skip(id, "预约已失效");
        else return true;
        return false;
    }

    public List<ReminderMapper.Entry> list(long slot) {
        require(slot, false);
        return reminders.list(slot);
    }

    @Transactional
    public int retry(long slotId, Long eventId) {
        if (eventId != null && eventId <= 0) throw new ApiException(HttpStatus.BAD_REQUEST, "事件 ID 须为正整数");
        var slot = require(slotId, true);
        int count = 0;
        for (long id : reminders.failures(slotId, eventId)) {
            var at = now();
            if (prepare(id, slot, at)) count += reminders.retry(id, at);
        }
        return count;
    }

    private ClinicSlot require(long id, boolean lock) {
        if (id <= 0) throw new ApiException(HttpStatus.BAD_REQUEST, "排班 ID 须为正整数");
        var slot = lock && slots.lockById(id) == null ? null : slots.findById(id);
        if (slot == null) throw new ApiException(HttpStatus.NOT_FOUND, "排班不存在");
        return slot;
    }
}

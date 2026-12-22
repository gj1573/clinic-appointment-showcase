package com.clinic.service;

import com.clinic.mapper.ClinicSlotMapper;
import com.clinic.mapper.ExpiryMapper;
import com.clinic.mapper.WaitlistMapper;
import com.clinic.mapper.ExpiryMapper.Candidate;
import com.clinic.model.SlotPeriod;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.LocalDateTime;

@Service
public class ExpiryService {
    private static final Logger log = LoggerFactory.getLogger(ExpiryService.class);
    private final Clock clock;
    private final ExpiryMapper expiry;
    private final ClinicSlotMapper slots;
    private final TransactionTemplate transaction;
    private final WaitlistService waitlist;
    private final WaitlistMapper entries;
    private final int size;

    public ExpiryService(Clock clock, ExpiryMapper expiry, ClinicSlotMapper slots,
                         WaitlistService waitlist, WaitlistMapper entries,
                         PlatformTransactionManager manager, @Value("${clinic.booking.expiry-batch-size}") int size) {
        if (size < 1) throw new IllegalArgumentException("到期扫描批大小须为正数");
        this.waitlist = waitlist;
        this.entries = entries;
        this.clock = clock;
        this.expiry = expiry;
        this.slots = slots;
        this.transaction = new TransactionTemplate(manager);
        this.transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.size = size;
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
    }

    // 首次调度无延迟。关闭确认开关只改变新单，仍须补扫存量。
    @Scheduled(fixedDelayString = "${clinic.booking.expiry-delay-ms}")
    public void scan() {
        var through = now();
        Candidate after = null;
        do {
            after = scanBatch(through, after);
        } while (after != null);
        expireWaiting(through);
        log.debug("到期扫描完成 {}", through);
    }

    // 即使本场所有人都已确认、没有到期占号，开诊仍须结束等待。
    private void expireWaiting(LocalDateTime through) {
        long after = 0;
        while (true) {
            var ids = entries.started(after, through, SlotPeriod.AM.startTime(), SlotPeriod.PM.startTime(), size);
            for (long id : ids) {
                try {
                    transaction.executeWithoutResult(tx -> {
                        if (slots.lockById(id) != null && !now().isBefore(slots.findById(id).startsAt().toLocalDateTime())) {
                            entries.expireWaiting(id);
                        }
                    });
                } catch (RuntimeException failure) {
                    log.error("排班 {} 结束候补回滚，下轮重试", id, failure);
                }
                after = id;
            }
            if (ids.size() < size) return;
        }
    }

    Candidate scanBatch(LocalDateTime through, Candidate after) {
        var rows = expiry.due(through, after, size);
        int released = 0;
        for (var row : rows) {
            try {
                if (Boolean.TRUE.equals(transaction.execute(tx -> release(row)))) released++;
            } catch (RuntimeException failure) {
                log.error("预约 {} 释放回滚，下轮重试", row.id(), failure);
            }
        }
        if (!rows.isEmpty()) log.info("到期扫描 {}，候选 {}，释放 {}", through, rows.size(), released);
        // 不因某一笔回滚而从头读取同一批。
        return rows.size() == size ? rows.get(size - 1) : null;
    }

    private boolean release(Candidate row) {
        if (slots.lockById(row.slotId()) == null) throw new IllegalStateException("找不到排班");
        var lockedAt = now();
        int changed = expiry.expire(row.id(), row.slotId(), lockedAt);
        log.debug("到期核对 {}，锁内时间 {}，命中 {}", row.id(), lockedAt, changed);
        if (changed == 0) return false;
        waitlist.release(row.slotId(), row.id(), "EXPIRED", lockedAt);
        return true;
    }
}

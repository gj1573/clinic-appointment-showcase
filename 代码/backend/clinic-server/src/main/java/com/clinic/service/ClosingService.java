package com.clinic.service;

import com.clinic.mapper.ClosingMapper;
import com.clinic.model.SlotPeriod;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

@Service
public class ClosingService {
    private static final Logger log = LoggerFactory.getLogger(ClosingService.class);
    private static final int BATCH = 50;
    private final Clock clock;
    private final ClosingMapper mapper;
    private final TransactionTemplate transaction;

    public ClosingService(Clock clock, ClosingMapper mapper, PlatformTransactionManager manager) {
        this.clock = clock;
        this.mapper = mapper;
        this.transaction = new TransactionTemplate(manager);
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
    }

    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        mapper.enable(SlotPeriod.firstFullStart(now()));
        log.info("签到管理首个完整时段 {}", mapper.firstStart());
        scan();
    }

    @Scheduled(initialDelayString = "${CLINIC_CLOSING_DELAY_MS:60000}",
               fixedDelayString = "${CLINIC_CLOSING_DELAY_MS:60000}")
    public void scan() {
        LocalDateTime first = mapper.firstStart();
        if (first == null) return; // 启动初始化尚未完成
        LocalDateTime cutoff = now();
        int hits = 0;
        for (SlotPeriod period : SlotPeriod.values()) {
            LocalDate through = cutoff.toLocalDate();
            if (cutoff.isBefore(period.endsAt(through).toLocalDateTime())) through = through.minusDays(1);
            long after = 0;
            List<Long> batch;
            do {
                batch = mapper.candidates(period, through, after, BATCH);
                for (long slot : batch) {
                    after = slot;
                    try {
                        Integer changed = transaction.execute(tx -> close(slot, period, first));
                        if (changed != null) {
                            hits += changed;
                            log.info("收诊排班 {}，标记 {} 笔", slot, changed);
                        }
                    } catch (RuntimeException failure) {
                        log.error("收诊排班 {} 回滚，下轮重试", slot, failure);
                    }
                }
            } while (batch.size() == BATCH);
        }
        log.debug("收诊扫描 {}，命中 {} 笔", cutoff, hits);
    }

    private Integer close(long slot, SlotPeriod period, LocalDateTime first) {
        LocalDate date = mapper.lockUnclosed(slot, period);
        LocalDateTime lockedAt = now();
        if (date == null || lockedAt.isBefore(period.endsAt(date).toLocalDateTime())) return null;
        int changed = mapper.mark(slot, !period.startsAt(date).toLocalDateTime().isBefore(first));
        if (mapper.close(slot, lockedAt) != 1) throw new IllegalStateException("排班收诊状态已变化");
        return changed;
    }
}

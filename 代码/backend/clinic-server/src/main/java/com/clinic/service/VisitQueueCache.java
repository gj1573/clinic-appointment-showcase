package com.clinic.service;

import com.clinic.mapper.ClinicSlotMapper;
import com.clinic.mapper.VisitMapper;
import com.clinic.model.Appointment;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.concurrent.TimeUnit;

@Component
public class VisitQueueCache {
    static final Comparator<Appointment> ORDER = Comparator.comparingLong(row -> row.queue().sortSeq());
    private static final Logger log = LoggerFactory.getLogger(VisitQueueCache.class);
    private static final DefaultRedisScript<List> READ = new DefaultRedisScript<>("""
            if redis.call('GET',KEYS[2]) ~= ARGV[1] then return nil end
            return redis.call('ZRANGE',KEYS[1],0,-1,'WITHSCORES')
            """, List.class);
    private static final DefaultRedisScript<Long> REPLACE = new DefaultRedisScript<>("""
            redis.call('DEL',KEYS[1])
            for i=2,#ARGV,2 do redis.call('ZADD',KEYS[1],ARGV[i],ARGV[i+1]) end
            redis.call('EXPIRE',KEYS[1],3600)
            redis.call('SET',KEYS[2],ARGV[1],'EX',3600)
            return 1
            """, Long.class);

    private final boolean enabled;
    private final String prefix;
    private final StringRedisTemplate redis;
    private final VisitMapper visits;
    private final ClinicSlotMapper slots;
    private final TransactionTemplate transaction;
    private volatile long retryAt = System.nanoTime();

    public VisitQueueCache(@Value("${clinic.visits.cache-enabled}") boolean enabled,
                           @Value("${clinic.visits.cache-prefix}") String prefix,
                           StringRedisTemplate redis, VisitMapper visits, ClinicSlotMapper slots,
                           PlatformTransactionManager manager) {
        this.enabled = enabled;
        this.prefix = prefix;
        this.redis = redis;
        this.visits = visits;
        this.slots = slots;
        this.transaction = new TransactionTemplate(manager);
    }

    private List<String> keys(long slot) {
        String key = prefix + ":{" + slot + "}";
        return List.of(key + ":waiting", key + ":version");
    }

    private boolean available() {
        return enabled && System.nanoTime() - retryAt >= 0;
    }

    // Redis 只提供排序，姓名、归属和状态始终来自本次授权查询。逐项核对也能识别同版本的部分丢失。
    List<Appointment> order(long slot, List<Appointment> waiting) {
        if (available()) {
            try {
                List<?> entries = redis.execute(READ, keys(slot), String.valueOf(visits.version(slot)));
                if (entries != null && entries.size() == waiting.size() * 2) {
                    var rows = new HashMap<String, Appointment>();
                    for (var row : waiting) rows.put(Long.toString(row.id()), row);
                    var ordered = new ArrayList<Appointment>();
                    for (int i = 0; i < entries.size(); i += 2) {
                        Appointment row = rows.remove(entries.get(i));
                        if (row == null || !Long.toString(row.queue().sortSeq()).equals(entries.get(i+1))) break;
                        ordered.add(row);
                    }
                    if (ordered.size() == waiting.size()) return ordered;
                }
                rebuild(slot);
            } catch (RuntimeException failure) {
                bypass(failure);
            }
        }
        waiting.sort(ORDER);
        return waiting;
    }

    // 写事务已提交。旧回调和读缺失都只携带排班号，重新抢锁后读取最新版本，禁止写回旧请求的快照。
    void rebuild(long slot) {
        if (!available()) return;
        try {
            transaction.executeWithoutResult(tx -> {
                if (slots.lockById(slot) == null) return;
                var args = new ArrayList<String>();
                args.add(Long.toString(visits.version(slot)));
                for (var row : visits.waiting(slot)) {
                    args.add(Long.toString(row.sortSeq()));
                    args.add(Long.toString(row.appointmentId()));
                }
                redis.execute(REPLACE, keys(slot), args.toArray());
            });
        } catch (RuntimeException failure) {
            bypass(failure);
        }
    }

    private void bypass(RuntimeException failure) {
        retryAt = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        log.warn("候诊缓存不可用，继续使用 MySQL", failure);
    }
}

package com.clinic.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

/** 按排班限制同时进入挂号事务的新请求数。Redis 异常时放行，由 MySQL 保证库存正确。 */
@Component
public class BookingAdmission {
    private static final Logger log = LoggerFactory.getLogger(BookingAdmission.class);
    private static final long LEASE_MS = 15_000;
    private static final long REDIS_RETRY_NANOS = TimeUnit.SECONDS.toNanos(5);
    // 每个排班一个有序集合。成员是请求各自的许可，分数是用 Redis 时间计算的过期毫秒数。
    // 清理过期成员、检查上限和写入许可在同一段 Lua 脚本中原子执行。
    private static final DefaultRedisScript<Long> ACQUIRE = new DefaultRedisScript<>("""
            redis.replicate_commands()
            local time = redis.call('TIME')
            local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
            local key = KEYS[1]
            redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
            if redis.call('ZCARD', key) >= tonumber(ARGV[1]) then
                return 0
            end
            redis.call('ZADD', key, now + tonumber(ARGV[2]), ARGV[3])
            redis.call('PEXPIRE', key, ARGV[2])
            return 1
            """, Long.class);

    private final StringRedisTemplate redis;
    private final int limit;
    private final String keyPrefix;
    private final AtomicLong redisRetryAt = new AtomicLong(System.nanoTime());

    public BookingAdmission(StringRedisTemplate redis,
                            @Value("${clinic.booking.redis-limit}") int limit,
                            @Value("${clinic.booking.redis-key-prefix}") String keyPrefix) {
        if (limit < 0 || keyPrefix.isBlank()) {
            throw new IllegalArgumentException("挂号并发上限不能为负数，Redis 键前缀不能为空");
        }
        this.redis = redis;
        this.limit = limit;
        this.keyPrefix = keyPrefix;
    }

    public <T> T execute(long slotId, Supplier<T> admitted, Supplier<T> busy) {
        // 上限为 0 时关闭准入。Redis 出错后在短暂冷却期内直接走数据库。
        if (limit == 0 || System.nanoTime() - redisRetryAt.get() < 0) return admitted.get();

        String key = keyPrefix + ":" + slotId;
        String lease = UUID.randomUUID().toString();
        Long acquired;
        try {
            acquired = redis.execute(ACQUIRE, List.of(key), Integer.toString(limit),
                    Long.toString(LEASE_MS), lease);
        } catch (DataAccessException exception) {
            temporarilyBypassRedis(exception);
            return admitted.get();
        }
        if (Long.valueOf(0).equals(acquired)) return busy.get();
        if (!Long.valueOf(1).equals(acquired)) {
            temporarilyBypassRedis(new IllegalStateException("挂号准入脚本返回异常"));
            return admitted.get();
        }

        try {
            return admitted.get();
        } finally {
            try {
                // 只删除本请求的许可。进程中断或释放失败时，过期时间负责回收。
                redis.opsForZSet().remove(key, lease);
            } catch (DataAccessException exception) {
                temporarilyBypassRedis(exception);
            }
        }
    }

    private void temporarilyBypassRedis(RuntimeException exception) {
        // 用单调时钟计算冷却期，并用 CAS 避免同一批故障刷出多条日志。
        long deadline = redisRetryAt.get();
        long now = System.nanoTime();
        if (now - deadline >= 0 && redisRetryAt.compareAndSet(deadline, now + REDIS_RETRY_NANOS)) {
            log.warn("Redis 挂号准入暂时不可用，挂号请求继续由 MySQL 处理：{}", exception.getMessage());
        }
    }
}

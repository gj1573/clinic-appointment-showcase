package com.clinic.mapper;

import org.apache.ibatis.annotations.Arg;
import org.apache.ibatis.annotations.ConstructorArgs;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;
import java.util.List;

public interface ExpiryMapper {
    // 截止时间仅作翻页游标。写入时重新核对库中的期限。
    record Candidate(long id, long slotId, LocalDateTime expiresAt) {}

    @Select("""
            <script>
            SELECT id, slot_id, expires_at FROM appointment
            WHERE status='PENDING' AND expires_at &lt;= #{through}
            <if test="after != null">
              AND (expires_at &gt; #{after.expiresAt}
                OR (expires_at = #{after.expiresAt} AND id &gt; #{after.id}))
            </if>
            ORDER BY expires_at, id LIMIT #{limit}
            </script>
            """)
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class),
            @Arg(column = "slot_id", javaType = long.class),
            @Arg(column = "expires_at", javaType = LocalDateTime.class)
    })
    List<Candidate> due(@Param("through") LocalDateTime through, @Param("after") Candidate after,
                        @Param("limit") int limit);

    @Update("""
            UPDATE appointment SET status='EXPIRED'
            WHERE id=#{id} AND slot_id=#{slot} AND status='PENDING' AND expires_at <= #{now}
            """)
    int expire(@Param("id") long id, @Param("slot") long slot, @Param("now") LocalDateTime now);
}

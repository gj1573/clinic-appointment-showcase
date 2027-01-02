package com.clinic.mapper;

import com.clinic.model.ClinicSlot;
import com.clinic.model.SlotPeriod;
import org.apache.ibatis.annotations.Arg;
import org.apache.ibatis.annotations.ConstructorArgs;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.ResultMap;
import org.apache.ibatis.annotations.Results;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

/** 排班 SQL。创建、取消和接诊共用按排班主键加行锁的入口。 */
public interface ClinicSlotMapper {
    String SLOTS = """
            SELECT s.id, s.doctor_id, doctor.name AS doctor_name, d.id AS department_id,
                   d.name AS department_name, s.service_date, s.period, s.capacity, s.remaining, s.status
            FROM clinic_slot s
            JOIN staff doctor ON doctor.id = s.doctor_id
            JOIN department d ON d.id = doctor.department_id

            """;

    @Insert("""
            INSERT INTO clinic_slot (doctor_id, service_date, period, capacity, remaining)
            VALUES (#{doctorId}, #{date}, #{period}, #{capacity}, #{capacity})
            """)
    void insert(@Param("doctorId") long doctorId, @Param("date") LocalDate date,
                @Param("period") SlotPeriod period, @Param("capacity") int capacity);

    String BY_DATE = SLOTS + " WHERE s.service_date = #{date}";

    @Select(SLOTS + " WHERE s.id = #{slotId} AND s.doctor_id = #{doctorId}")
    @ResultMap("clinicSlot")
    ClinicSlot findOwned(@Param("slotId") long slotId, @Param("doctorId") long doctorId);

    // 必须在事务中调用，排班行锁持续到事务提交或回滚。
    @Select("SELECT id FROM clinic_slot WHERE id = #{slotId} FOR UPDATE")
    Long lockById(long slotId);

    @Select(SLOTS + " WHERE s.id=#{id}")
    @ResultMap("clinicSlot")
    ClinicSlot findById(long id);

    @Select("SELECT closed_at IS NOT NULL FROM clinic_slot WHERE id=#{slotId}")
    boolean closed(long slotId);

    // 扣号时再次检查余号与开始时间，返回 0 表示此次扣减被拒绝。
    @Update("""
            UPDATE clinic_slot SET remaining = remaining - 1
            WHERE id = #{slotId} AND status='OPEN' AND remaining > 0 AND closed_at IS NULL
              AND TIMESTAMP(service_date, CASE period WHEN 'AM' THEN #{am} ELSE #{pm} END) > #{now}
            """)
    int takeOne(@Param("slotId") long slotId, @Param("now") LocalDateTime now,
                @Param("am") LocalTime am, @Param("pm") LocalTime pm);

    // 回补也限制最大值，避免余号超过该排班发布的容量。
    @Update("UPDATE clinic_slot SET remaining = remaining + 1 WHERE id = #{slotId} AND status='OPEN' AND remaining < capacity")
    int returnOne(long slotId);

    @Select(BY_DATE + " AND s.doctor_id = #{doctorId} AND s.period = #{period}")
    @Results(id = "clinicSlot")
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class, id = true),
            @Arg(column = "doctor_id", javaType = long.class),
            @Arg(column = "doctor_name", javaType = String.class),
            @Arg(column = "department_id", javaType = long.class),
            @Arg(column = "department_name", javaType = String.class),
            @Arg(column = "service_date", javaType = LocalDate.class),
            @Arg(column = "period", javaType = SlotPeriod.class),
            @Arg(column = "capacity", javaType = int.class),
            @Arg(column = "remaining", javaType = int.class),
            @Arg(column = "status", javaType = String.class)
    })
    ClinicSlot find(@Param("doctorId") long doctorId, @Param("date") LocalDate date,
                    @Param("period") SlotPeriod period);

    @Select(BY_DATE + " ORDER BY s.period, s.doctor_id")
    @ResultMap("clinicSlot")
    List<ClinicSlot> listByDate(LocalDate date);

    @Select(SLOTS + """
            WHERE s.doctor_id=#{doctor} AND s.id<>#{source} AND s.status='OPEN' AND s.closed_at IS NULL
              AND s.remaining>0 AND s.service_date>=#{today}
              AND NOT EXISTS (SELECT 1 FROM appointment a WHERE a.slot_id=s.id AND a.active_patient_id=#{patient})
            ORDER BY s.service_date,s.period,s.id
            """)
    @ResultMap("clinicSlot")
    List<ClinicSlot> alternatives(@Param("doctor") long doctor, @Param("source") long source,
                                  @Param("patient") long patient, @Param("today") LocalDate today);

    @Select(BY_DATE + " AND s.status='OPEN' AND s.closed_at IS NULL AND d.id = #{departmentId} ORDER BY s.period, s.doctor_id")
    @ResultMap("clinicSlot")
    List<ClinicSlot> listByDepartment(@Param("departmentId") long departmentId, @Param("date") LocalDate date);
}

package com.clinic.mapper;

import com.clinic.model.Appointment;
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
import java.util.List;

/** 预约 SQL。联表查询为患者和医生页面提供姓名、科室及时段。 */
public interface AppointmentMapper {
    String COLUMNS = """
            SELECT a.id, a.patient_id, p.display_name AS patient_name, a.slot_id,
                   doctor.name AS doctor_name, d.name AS department_name,
                   s.service_date, s.period, a.status, a.attendance, s.closed_at IS NOT NULL AS ended,
                   q.queue_no, q.status AS queue_status, q.round_no, q.checked_in_at, q.sort_seq, a.cancelled_by, a.cancel_reason, a.cancelled_at, a.expires_at
            """;
    String TABLES = """
            FROM appointment a
            LEFT JOIN visit_queue q ON q.appointment_id = a.id
            JOIN patient_profile p ON p.id = a.patient_id
            JOIN clinic_slot s ON s.id = a.slot_id
            JOIN staff doctor ON doctor.id = s.doctor_id
            JOIN department d ON d.id = doctor.department_id
            """;
    String APPOINTMENTS = COLUMNS + ", NULL AS ahead_count, NULL AS rescheduled_to_id " + TABLES;
    // 外层按登录账号限制，内层按全场候诊索引计数。两者共享同一个读快照。
    String PATIENT_APPOINTMENTS = COLUMNS + """
            , CASE WHEN q.status='WAITING' AND s.closed_at IS NULL THEN (
                SELECT COUNT(*) FROM visit_queue ahead FORCE INDEX (idx_queue_head)
                WHERE ahead.slot_id=q.slot_id AND ahead.status='WAITING'
                  AND (ahead.sort_seq < q.sort_seq OR (ahead.sort_seq=q.sort_seq AND ahead.id < q.id))
              ) END AS ahead_count,
              (SELECT r.new_appointment_id FROM appointment_reschedule r
                WHERE r.successful_source_id=a.id AND r.owner_user_id=a.owner_user_id) AS rescheduled_to_id
            """ + TABLES;

    @Insert("""
            INSERT INTO appointment (owner_user_id, patient_id, slot_id, status, request_id, expires_at)
            VALUES (#{ownerUserId}, #{patientId}, #{slotId}, #{status}, #{requestId}, #{expiresAt})
            """)
    int insert(@Param("ownerUserId") long ownerUserId, @Param("patientId") long patientId,
                @Param("slotId") long slotId, @Param("requestId") String requestId,
                @Param("status") String status, @Param("expiresAt") java.time.LocalDateTime expiresAt);

    // 按账号和请求键取回预约，和数据库的幂等唯一索引对应。
    @Select(PATIENT_APPOINTMENTS + " WHERE a.owner_user_id = #{ownerUserId} AND a.request_id = #{requestId}")
    @Results(id = "appointment")
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class, id = true),
            @Arg(column = "patient_id", javaType = long.class),
            @Arg(column = "patient_name", javaType = String.class),
            @Arg(column = "slot_id", javaType = long.class),
            @Arg(column = "doctor_name", javaType = String.class),
            @Arg(column = "department_name", javaType = String.class),
            @Arg(column = "service_date", javaType = LocalDate.class),
            @Arg(column = "period", javaType = SlotPeriod.class),
            @Arg(column = "status", javaType = String.class),
            @Arg(column = "attendance", javaType = String.class),
            @Arg(column = "ended", javaType = boolean.class),
            @Arg(column = "queue_no", javaType = Integer.class),
            @Arg(column = "queue_status", javaType = String.class),
            @Arg(column = "round_no", javaType = Integer.class),
            @Arg(column = "checked_in_at", javaType = java.time.LocalDateTime.class),
            @Arg(column = "sort_seq", javaType = Long.class),
            @Arg(column = "ahead_count", javaType = Integer.class),
            @Arg(column = "cancelled_by", javaType = String.class),
            @Arg(column = "cancel_reason", javaType = String.class),
            @Arg(column = "cancelled_at", javaType = java.time.LocalDateTime.class),
            @Arg(column = "expires_at", javaType = java.time.LocalDateTime.class),
            @Arg(column = "rescheduled_to_id", javaType = Long.class)
    })
    Appointment findByRequest(@Param("ownerUserId") long ownerUserId, @Param("requestId") String requestId);

    @Select(PATIENT_APPOINTMENTS + " WHERE a.owner_user_id = #{ownerUserId} ORDER BY a.created_at DESC, a.id DESC")
    @ResultMap("appointment")
    List<Appointment> listByOwner(long ownerUserId);

    // 把患者归属放进 SQL，避免根据预约 ID 读到别人的记录。
    @Select(PATIENT_APPOINTMENTS + " WHERE a.id = #{id} AND a.owner_user_id = #{ownerUserId}")
    @ResultMap("appointment")
    Appointment findByOwner(@Param("id") long id, @Param("ownerUserId") long ownerUserId);

    // 医生归属来自预约对应的排班。
    @Select(APPOINTMENTS + " WHERE a.id = #{id} AND s.doctor_id = #{doctorId} AND a.status NOT IN ('PENDING','EXPIRED')")
    @ResultMap("appointment")
    Appointment findByDoctor(@Param("id") long id, @Param("doctorId") long doctorId);

    @Select(APPOINTMENTS + """
            WHERE s.doctor_id = #{doctorId} AND s.service_date = #{date}
              AND a.status IN ('BOOKED', 'SEEN')
            ORDER BY s.period, a.id
            """)
    @ResultMap("appointment")
    List<Appointment> listByDoctor(@Param("doctorId") long doctorId, @Param("date") LocalDate date);

    @Select(APPOINTMENTS + """
            WHERE s.doctor_id = #{doctorId} AND a.slot_id = #{slotId}
              AND q.status IN ('WAITING', 'CALLED', 'IN_SERVICE', 'MISSED')
            """)
    @ResultMap("appointment")
    List<Appointment> activeQueue(@Param("doctorId") long doctorId, @Param("slotId") long slotId);

    @Update("""
            UPDATE appointment SET status='CANCELLED', cancelled_by='PATIENT', cancelled_at=#{now}
            WHERE id=#{id} AND (status='BOOKED' OR (status='PENDING' AND expires_at > #{now}))
            """)
    int cancel(@Param("id") long id, @Param("now") java.time.LocalDateTime now);

    @Update("""
            UPDATE appointment SET status='BOOKED'
            WHERE id=#{id} AND status='PENDING' AND expires_at > #{now}
            """)
    int confirm(@Param("id") long id, @Param("now") java.time.LocalDateTime now);

    @Update("""
            UPDATE appointment SET status='CANCELLED', cancelled_by='PATIENT', cancelled_at=#{now}
            WHERE id=#{id} AND owner_user_id=#{owner} AND patient_id=#{patient} AND slot_id=#{slot}
              AND status='BOOKED' AND attendance IS NULL
              AND NOT EXISTS (SELECT 1 FROM visit_queue WHERE appointment_id=#{id})
            """)
    int cancelForMove(@Param("id") long id, @Param("owner") long owner, @Param("patient") long patient,
                      @Param("slot") long slot, @Param("now") java.time.LocalDateTime now);

    // 只有已预约状态能进入终态，受影响行数用于判断本次是否完成转换。
    @Update("UPDATE appointment SET status = 'SEEN' WHERE id = #{id} AND status = 'BOOKED'")
    int startVisit(long id);

    @Update("""
            UPDATE appointment SET attendance='REVIEWED', reviewed_by=#{doctor}, reviewed_at=#{now}, review_note=#{note}
            WHERE id=#{id} AND status='BOOKED' AND attendance='REVIEW_REQUIRED'
            """)
    int review(@Param("id") long id, @Param("doctor") long doctor, @Param("note") String note,
               @Param("now") java.time.LocalDateTime now);

    @Select("SELECT review_note FROM appointment WHERE id=#{id} AND reviewed_by=#{doctor}")
    String reviewNote(@Param("id") long id, @Param("doctor") long doctor);
}

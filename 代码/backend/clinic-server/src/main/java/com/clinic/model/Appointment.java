package com.clinic.model;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;

/** 预约查询和接口返回对象。SQL 提供预约状态和关联资料，开始时间由日期与时段推导。 */
public record Appointment(long id, long patientId, String patientName, long slotId,
                          String doctorName, String departmentName, LocalDate date,
                          SlotPeriod period, String status, String attendance, boolean ended, Ticket queue,
                          String cancelledBy, String cancelReason, OffsetDateTime cancelledAt,
                          OffsetDateTime expiresAt, OffsetDateTime serverNow, boolean canCheckIn,
                          @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                          Long rescheduledToId) {
    public record Ticket(int number, String status, int round, OffsetDateTime checkedInAt,
                         @com.fasterxml.jackson.annotation.JsonIgnore long sortSeq, Integer aheadCount) {}

    // LEFT JOIN 为空时保留 null，尤其是升级前已接诊的预约。
    public Appointment(long id, long patientId, String patientName, long slotId, String doctorName,
                       String departmentName, LocalDate date, SlotPeriod period, String status,
                       String attendance, boolean ended, Integer number, String queueStatus, Integer round, LocalDateTime checkedInAt,
                       Long sortSeq, Integer aheadCount, String cancelledBy, String cancelReason, LocalDateTime cancelledAt, LocalDateTime expiresAt, Long rescheduledToId) {
        this(id, patientId, patientName, slotId, doctorName, departmentName, date, period, status, attendance, ended,
                number == null ? null : new Ticket(number, queueStatus, round,
                        checkedInAt.atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime(), sortSeq, aheadCount), cancelledBy, cancelReason,
                cancelledAt == null ? null : cancelledAt.atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime(),
                expiresAt == null ? null : expiresAt.atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime(), null, false, rescheduledToId);
    }

    @JsonProperty
    @JsonFormat(pattern = "uuuu-MM-dd'T'HH:mm:ssXXX")
    public OffsetDateTime startsAt() {
        return period.startsAt(date);
    }

    @JsonProperty
    @JsonFormat(pattern = "uuuu-MM-dd'T'HH:mm:ssXXX")
    public OffsetDateTime endsAt() {
        return period.endsAt(date);
    }

    public boolean awaitingConfirmation(java.time.Instant now) {
        return "PENDING".equals(status) && expiresAt != null && now.isBefore(expiresAt.toInstant());
    }

    // 任务尚未落库时也按医院时间冻结操作，已收诊的历史场次不随时钟回拨开放。
    public Appointment asOf(java.time.Instant now) {
        boolean pending = "PENDING".equals(status);
        boolean closed = ended || !now.isBefore(endsAt().toInstant());
        boolean checkIn = "BOOKED".equals(status) && queue == null && !closed && !now.isBefore(startsAt().toInstant());
        Ticket ticket = queue;
        if (closed && queue != null && queue.aheadCount() != null) {
            ticket = new Ticket(queue.number(), queue.status(), queue.round(), queue.checkedInAt(), queue.sortSeq(), null);
        }
        if (!pending && closed == ended && checkIn == canCheckIn && ticket == queue) return this;
        return new Appointment(id, patientId, patientName, slotId, doctorName, departmentName,
                date, period, status, attendance, closed, ticket, cancelledBy, cancelReason, cancelledAt,
                expiresAt, pending ? now.atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime() : null, checkIn, rescheduledToId);
    }
}

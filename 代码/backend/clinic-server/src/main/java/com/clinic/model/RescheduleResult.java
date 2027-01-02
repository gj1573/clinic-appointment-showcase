package com.clinic.model;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;

public record RescheduleResult(String outcome, String requestId, OffsetDateTime decidedAt,
                               long patientId, String patientName, long doctorId, String doctorName,
                               Stop source, Stop target, Latest latest) {
    public record Stop(long appointmentId, long slotId, LocalDate date, SlotPeriod period) {}
    public record Latest(long appointmentId, long slotId, LocalDate date, SlotPeriod period, String status) {}
    public record Decision(long ownerUserId, String requestId, long sourceAppointmentId, long targetSlotId,
                           String outcome, Long newAppointmentId, String failureCode, Integer failureHttp,
                           String failureMessage, LocalDateTime decidedAt) {}
    public record Link(String requestId, LocalDateTime decidedAt, long sourceId, long newId, long targetSlotId,
                       long patientId, String patientName, long doctorId, String doctorName,
                       long sourceSlot, LocalDate sourceDate, SlotPeriod sourcePeriod,
                       LocalDate targetDate, SlotPeriod targetPeriod, String targetStatus, boolean valid) {}
}

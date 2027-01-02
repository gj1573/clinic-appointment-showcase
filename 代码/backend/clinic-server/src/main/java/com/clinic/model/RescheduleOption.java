package com.clinic.model;

import java.time.LocalDate;
import java.time.OffsetDateTime;

public record RescheduleOption(long slotId, long doctorId, String doctorName, LocalDate date,
                               SlotPeriod period, OffsetDateTime startsAt, OffsetDateTime endsAt, int remaining) {
    public static RescheduleOption of(ClinicSlot slot) {
        return new RescheduleOption(slot.id(), slot.doctorId(), slot.doctorName(), slot.date(),
                slot.period(), slot.startsAt(), slot.endsAt(), slot.remaining());
    }
}

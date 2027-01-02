package com.clinic.service;

import com.clinic.model.Appointment;
import com.clinic.model.SlotPeriod;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.LocalDate;

import static org.junit.jupiter.api.Assertions.*;

class ConfirmationTest {
    private final LocalDate day = LocalDate.of(2035, 1, 1);

    @ParameterizedTest
    @EnumSource(SlotPeriod.class)
    void deadlineNeverExceedsOpening(SlotPeriod period) {
        var start = period.startsAt(day).toLocalDateTime();
        assertEquals(start.minusMinutes(15), AppointmentService.deadline(start.minusMinutes(30), start));
        assertEquals(start, AppointmentService.deadline(start.minusMinutes(15), start));
        assertEquals(start, AppointmentService.deadline(start.minusSeconds(1), start));
    }

    @ParameterizedTest
    @ValueSource(strings = {"PENDING", "BOOKED", "SEEN", "CANCELLED", "EXPIRED"})
    void onlyPendingBeforeDeadlineMayConfirm(String status) {
        var end = SlotPeriod.AM.startsAt(day).minusMinutes(15);
        var row = new Appointment(1, 1, "小禾", 1, "林医生", "内科", day, SlotPeriod.AM,
                status, null, false, null, null, null, null, end, null, false, null);
        assertEquals(status.equals("PENDING"), row.awaitingConfirmation(end.toInstant().minusNanos(1)));
        assertFalse(row.awaitingConfirmation(end.toInstant()));
        assertFalse(row.awaitingConfirmation(end.toInstant().plusSeconds(1)));
        var later = row.asOf(end.plusHours(5).toInstant());
        assertEquals(status, later.status());
        assertEquals(end, later.expiresAt());
        if (status.equals("PENDING")) assertEquals(end.plusHours(5), later.serverNow());
    }
}

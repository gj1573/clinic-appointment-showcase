package com.clinic.service;

import com.clinic.model.ClinicSlot;
import com.clinic.model.SlotPeriod;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.LocalDate;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SuspensionTest {
    @ParameterizedTest
    @EnumSource(SlotPeriod.class)
    void fullSlotCanBeSuspendedOnlyBeforeStart(SlotPeriod period) {
        var date = LocalDate.of(2035, 1, 1);
        var full = new ClinicSlot(1, 2, "林医生", 1, "内科", date, period, 31, 0, "OPEN");
        var start = period.startsAt(date).toInstant();
        assertTrue(full.openBeforeStart(start.minusSeconds(1)));
        assertFalse(full.openBeforeStart(start));
        assertFalse(full.openBeforeStart(start.plusSeconds(1)));
    }

    @ParameterizedTest
    @EnumSource(SlotPeriod.class)
    void restoredCapacityDoesNotReopenSuspendedSlot(SlotPeriod period) {
        var date = LocalDate.of(2035, 1, 1);
        var stopped = new ClinicSlot(1, 2, "林医生", 1, "内科", date, period, 31, 31, "SUSPENDED");
        assertFalse(stopped.openBeforeStart(period.startsAt(date).toInstant().minusSeconds(1)));
    }
}

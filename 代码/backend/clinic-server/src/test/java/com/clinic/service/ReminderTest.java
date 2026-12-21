package com.clinic.service;

import com.clinic.model.SlotPeriod;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.LocalDate;

import static org.junit.jupiter.api.Assertions.*;

class ReminderTest {
    @ParameterizedTest
    @EnumSource(SlotPeriod.class)
    void hospitalWindow(SlotPeriod period) {
        var start = period.startsAt(LocalDate.of(2035, 1, 1)).toLocalDateTime();
        assertFalse(ReminderService.inWindow(start, start.minusMinutes(30).minusNanos(1), 30));
        assertTrue(ReminderService.inWindow(start, start.minusMinutes(30), 30));
        assertTrue(ReminderService.inWindow(start, start.minusNanos(1), 30));
        assertFalse(ReminderService.inWindow(start, start, 30));
        assertFalse(ReminderService.inWindow(start, start.minusSeconds(1), 0));
        assertTrue(ReminderService.inWindow(start, start.minusHours(12), 720));
    }
}

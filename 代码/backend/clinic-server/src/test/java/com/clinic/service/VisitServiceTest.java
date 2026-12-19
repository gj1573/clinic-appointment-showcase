package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.model.Appointment;
import com.clinic.model.SlotPeriod;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.http.HttpStatus;

import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneOffset;

import static org.junit.jupiter.api.Assertions.*;

class VisitServiceTest {
    private final LocalDate day = LocalDate.of(2035, 1, 1);

    @ParameterizedTest
    @EnumSource(SlotPeriod.class)
    void hospitalDayAndOpeningAreCheckedInShanghai(SlotPeriod period) {
        var start = period.startsAt(day);
        Clock clock = Clock.fixed(start.toInstant(), ZoneOffset.UTC);
        assertEquals(start.toLocalDateTime(), VisitService.openTime(clock, day, period));
        for (var time : new java.time.OffsetDateTime[]{start.minusSeconds(1), start.plusDays(1)}) {
            Clock outside = Clock.fixed(time.toInstant(), ZoneOffset.UTC);
            var failure = assertThrows(ApiException.class, () -> VisitService.openTime(outside, day, period));
            assertEquals(HttpStatus.CONFLICT, failure.status());
        }
    }

    @Test
    void onlyMatchingBookingAndQueueCanAdvance() {
        for (String status : new String[]{"BOOKED", "SEEN", "CANCELLED"}) {
            for (String progress : new String[]{null, "WAITING", "CALLED", "IN_SERVICE", "COMPLETED"}) {
                var ticket = progress == null ? null : new Appointment.Ticket(1, progress, 1, SlotPeriod.AM.startsAt(day));
                var row = new Appointment(1, 1, "小禾", 1, "林医生", "内科", day, SlotPeriod.AM, status, ticket);
                check(row, "BOOKED", "CALLED", status.equals("BOOKED") && "CALLED".equals(progress));
                check(row, "SEEN", "IN_SERVICE", status.equals("SEEN") && "IN_SERVICE".equals(progress));
            }
        }
    }

    private void check(Appointment row, String status, String progress, boolean allowed) {
        if (allowed) VisitService.requireState(row, status, progress, "状态冲突");
        else assertThrows(ApiException.class, () -> VisitService.requireState(row, status, progress, "状态冲突"));
    }
}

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
    void migrationStartsWithTheFirstFullPeriod() {
        var am = SlotPeriod.AM.startsAt(day).toLocalDateTime();
        var pm = SlotPeriod.PM.startsAt(day).toLocalDateTime();
        assertEquals(am, SlotPeriod.firstFullStart(am));
        assertEquals(pm, SlotPeriod.firstFullStart(am.plusNanos(1)));
        assertEquals(pm, SlotPeriod.firstFullStart(pm));
        assertEquals(am.plusDays(1), SlotPeriod.firstFullStart(pm.plusNanos(1)));
    }

    @ParameterizedTest
    @EnumSource(SlotPeriod.class)
    void closingIsExclusiveEvenBeforeTheScan(SlotPeriod period) {
        var end = period.endsAt(day);
        assertEquals(period == SlotPeriod.AM ? 12 : 17, end.getHour());
        assertEquals(end.minusSeconds(1).toLocalDateTime(), VisitService.openTime(
                Clock.fixed(end.minusSeconds(1).toInstant(), ZoneOffset.UTC), day, period));
        for (var time : new java.time.OffsetDateTime[]{end, end.plusSeconds(1)}) {
            var clock = Clock.fixed(time.toInstant(), ZoneOffset.UTC);
            assertEquals(HttpStatus.CONFLICT,
                    assertThrows(ApiException.class, () -> VisitService.openTime(clock, day, period)).status());
        }
    }

    @Test
    void onlyMatchingBookingAndQueueCanAdvance() {
        for (String status : new String[]{"BOOKED", "SEEN", "CANCELLED", "PENDING", "EXPIRED"}) {
            for (String progress : new String[]{null, "WAITING", "CALLED", "MISSED", "IN_SERVICE", "COMPLETED"}) {
                var ticket = progress == null ? null : new Appointment.Ticket(1, progress, 1, SlotPeriod.AM.startsAt(day), 1, null);
                var row = new Appointment(1, 1, "小禾", 1, "林医生", "内科", day, SlotPeriod.AM, status, null, false, ticket, null, null, null, null, null, false, null);
                check(row, "BOOKED", "CALLED", status.equals("BOOKED") && "CALLED".equals(progress));
                check(row, "BOOKED", "MISSED", status.equals("BOOKED") && "MISSED".equals(progress));
                check(row, "SEEN", "IN_SERVICE", status.equals("SEEN") && "IN_SERVICE".equals(progress));
            }
        }
    }

    @ParameterizedTest
    @EnumSource(SlotPeriod.class)
    void closingHidesTheCountEvenBeforeTheSweep(SlotPeriod period) {
        var ticket = new Appointment.Ticket(1, "WAITING", 2, period.startsAt(day), 4, 2);
        var row = new Appointment(1, 1, "小禾", 1, "林医生", "内科", day, period, "BOOKED", null, false,
                ticket, null, null, null, null, null, false, null);
        var end = row.endsAt().toInstant();
        assertEquals(2, row.asOf(end.minusNanos(1)).queue().aheadCount());
        var closed = row.asOf(end);
        assertTrue(closed.ended());
        assertNull(closed.queue().aheadCount());
        assertEquals(2, closed.queue().round());
        assertNull(closed.asOf(end.minusSeconds(1)).queue().aheadCount());
    }

    @Test
    void onlyDisplayedRoundCanAdvance() {
        var ticket = new Appointment.Ticket(1, "CALLED", 2, SlotPeriod.AM.startsAt(day), 1, null);
        var row = new Appointment(1, 1, "小禾", 1, "林医生", "内科", day, SlotPeriod.AM, "BOOKED", null, false, ticket, null, null, null, null, null, false, null);
        VisitService.requireRound(row, 2);
        for (int stale : new int[]{1, 3}) {
            assertEquals(HttpStatus.CONFLICT,
                    assertThrows(ApiException.class, () -> VisitService.requireRound(row, stale)).status());
        }
        assertEquals(HttpStatus.BAD_REQUEST,
                assertThrows(ApiException.class, () -> VisitService.requireRound(row, null)).status());
    }

    private void check(Appointment row, String status, String progress, boolean allowed) {
        if (allowed) VisitService.requireState(row, status, progress, "状态冲突");
        else assertThrows(ApiException.class, () -> VisitService.requireState(row, status, progress, "状态冲突"));
    }
}

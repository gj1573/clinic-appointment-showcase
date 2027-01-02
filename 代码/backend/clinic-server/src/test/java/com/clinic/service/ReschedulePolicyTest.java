package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.common.RequestKey;
import com.clinic.model.Appointment;
import com.clinic.model.RescheduleResult.Decision;
import com.clinic.model.SlotPeriod;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import java.time.LocalDateTime;
import static org.junit.jupiter.api.Assertions.*;

class ReschedulePolicyTest {
    @Test void orderAndDeadline() {
        assertArrayEquals(new long[]{2,10}, ReschedulePolicy.order(10,2));
        assertArrayEquals(new long[]{2}, ReschedulePolicy.order(2,2));
        var start = LocalDateTime.parse("2035-01-02T09:00:00");
        assertTrue(ReschedulePolicy.before(start.minusNanos(1000), start, start.plusHours(5)));
        assertFalse(ReschedulePolicy.before(start, start, start.plusHours(5)));
        assertFalse(ReschedulePolicy.before(start, start.plusHours(5), start));
        assertEquals(start,AppointmentService.deadline(start.minusMinutes(5),start));
    }
    @Test void uuidAndDecisionAreBoundToTheOriginalPair() {
        String key = RequestKey.parse("49199F55-1E67-497C-BC47-EFB959A7B418");
        assertEquals("r-49199f551e67497cbc47efb959a7b418", ReschedulePolicy.internalKey(key));
        var rejected = new Decision(1, key, 4, 2, "REJECTED", null,
                "TARGET_FULL", 409, "目标排班已满，请重新选择", LocalDateTime.of(2035,1,1,8,0));
        assertSame(rejected, RescheduleService.bound(rejected, 4, 2));
        assertEquals(409, assertThrows(ApiException.class, () -> RescheduleService.bound(rejected, 4, 3)).status().value());
        assertEquals(409, assertThrows(ApiException.class, () -> RescheduleService.bound(rejected, 3, 2)).status().value());
        for (var reason : ReschedulePolicy.Rejection.values()) {
            assertEquals(reason == ReschedulePolicy.Rejection.TARGET_NOT_FOUND ? 404 : 409, reason.http());
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void onlyPendingHasAnActiveConfirmationWindow(boolean enabled) {
        var start = LocalDateTime.of(2035, 1, 1, 9, 0);
        var at = start.minusMinutes(5);
        var day = start.toLocalDate();
        var end = enabled ? AppointmentService.deadline(at, start).atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime() : null;
        var created = new Appointment(5, 3, "小禾", 2, "林医生", "内科", day, SlotPeriod.AM,
                enabled ? "PENDING" : "BOOKED", null, false, null, null, null, null, end, null, false, null);
        assertEquals(enabled, created.awaitingConfirmation(at.atZone(SlotPeriod.HOSPITAL_ZONE).toInstant()));
        assertFalse(created.awaitingConfirmation(created.startsAt().toInstant()));
        var ticket = new Appointment.Ticket(1, "WAITING", 1, created.startsAt(), 1, 0);
        var checked = new Appointment(5, 3, "小禾", 2, "林医生", "内科", day, SlotPeriod.AM,
                "BOOKED", null, false, ticket, null, null, null, end, null, false, null);
        assertFalse(checked.awaitingConfirmation(at.atZone(SlotPeriod.HOSPITAL_ZONE).toInstant()));
        assertFalse(checked.asOf(created.startsAt().toInstant()).canCheckIn());
    }
}

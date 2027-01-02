package com.clinic.service;

import com.clinic.model.RescheduleResult.Link;
import com.clinic.model.SlotPeriod;
import java.time.LocalDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class RescheduleHistoryTest {
    private Link edge(long source, long target, long slot, long next) {
        var at = LocalDateTime.parse("2035-01-01T08:00:00");
        return new Link("key" + source, at, source, target, next, 11, "小禾", 10, "林医生", slot,
                at.toLocalDate(), SlotPeriod.AM, at.toLocalDate(), SlotPeriod.PM, "CANCELLED", true);
    }

    @Test void followsIdsNotSlotsOrDates() {
        var first = edge(1,2,10,20);
        var second = edge(2,3,20,10);
        var other = edge(4,5,10,30);
        var list = RescheduleReadService.resolve(List.of(second, first, other));
        assertEquals(2, list.get(1).target().appointmentId());
        assertEquals(3, list.get(1).latest().appointmentId());
        assertEquals("CANCELLED", list.get(1).latest().status());
        assertEquals(5, list.get(2).latest().appointmentId());
    }

    @Test void rejectsCyclesDuplicateSourcesAndBrokenLinks() {
        var first = edge(1,2,10,20);
        for (var bad : List.of(edge(2,1,20,10),edge(1,3,10,30),edge(2,3,40,50)))
            assertThrows(IllegalStateException.class, () -> RescheduleReadService.resolve(List.of(first,bad)));
    }
}

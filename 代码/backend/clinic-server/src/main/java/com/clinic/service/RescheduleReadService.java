package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.mapper.RescheduleMapper;
import com.clinic.mapper.AppointmentMapper;
import com.clinic.model.RescheduleResult;
import com.clinic.model.RescheduleResult.*;
import com.clinic.model.SlotPeriod;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

@Service
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class RescheduleReadService {
    private final RescheduleMapper records;

    private final AppointmentMapper appointments;

    public RescheduleReadService(RescheduleMapper records, AppointmentMapper appointments) {
        this.records = records;
        this.appointments = appointments;
    }

    public Object lookup(long owner, long source, long target, String key) {
        if (appointments.findByOwner(source, owner) == null)
            throw new ApiException(HttpStatus.NOT_FOUND, "预约不存在");
        var decision = RescheduleService.bound(records.find(owner, key), source, target);
        if (decision != null && decision.newAppointmentId() != null) return response(decision);
        Map<String,Object> result = new LinkedHashMap<>();
        result.put("outcome", decision == null ? "UNKNOWN" : decision.outcome());
        result.put("requestId", key);
        result.put("sourceAppointmentId", source);
        result.put("targetSlotId", target);
        if (decision != null) {
            result.put("decidedAt", decision.decidedAt().atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime());
            result.put("failureCode", decision.failureCode());
            result.put("failureHttp", decision.failureHttp());
            result.put("failureMessage", decision.failureMessage());
        }
        return result;
    }

    public List<RescheduleResult> history(long owner) {
        return resolve(records.links(owner));
    }

    public RescheduleResult response(Decision decision) {
        if (decision.failureHttp() != null)
            throw new ApiException(HttpStatus.valueOf(decision.failureHttp()), decision.failureMessage());
        return resolve(records.links(decision.ownerUserId())).stream()
                .filter(r -> r.requestId().equals(decision.requestId())).findFirst().orElseThrow();
    }

    // 以预约号寻后继，支持同一人改回原场。迭代回填末笔，避免长链递归及重复查询。
    static List<RescheduleResult> resolve(List<Link> rows) {
        Map<Long,Link> edges = new HashMap<>();
        Set<Long> targets = new HashSet<>();
        for (var row : rows) {
            if (!row.valid() || edges.put(row.sourceId(), row) != null || !targets.add(row.newId()))
                throw new IllegalStateException("改签关联异常");
        }
        Map<Long,Latest> ends = new HashMap<>();
        List<RescheduleResult> results = new ArrayList<>();
        for (Link row : rows) {
            Set<Long> seen = new HashSet<>();
            Link step = row;
            while (!ends.containsKey(step.sourceId())) {
                if (!seen.add(step.sourceId())) throw new IllegalStateException("改签关联成环");
                Link next = edges.get(step.newId());
                if (next == null) {
                    ends.put(step.sourceId(), new Latest(step.newId(), step.targetSlotId(), step.targetDate(),
                            step.targetPeriod(), step.targetStatus()));
                    break;
                }
                if (next.sourceSlot()!=step.targetSlotId() || next.patientId()!=step.patientId()
                        || next.doctorId()!=step.doctorId()) throw new IllegalStateException("改签关联断裂");
                step = next;
            }
            Latest latest = ends.get(step.sourceId());
            for (long id : seen) ends.put(id, latest);
            results.add(new RescheduleResult("SUCCEEDED", row.requestId(),
                    row.decidedAt().atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime(),
                    row.patientId(), row.patientName(), row.doctorId(), row.doctorName(),
                    new Stop(row.sourceId(), row.sourceSlot(), row.sourceDate(), row.sourcePeriod()),
                    new Stop(row.newId(), row.targetSlotId(), row.targetDate(), row.targetPeriod()), latest));
        }
        return results;
    }
}

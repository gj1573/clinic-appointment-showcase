package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.mapper.*;
import com.clinic.model.*;
import com.clinic.model.RescheduleResult.Decision;
import com.clinic.service.ReschedulePolicy.Rejection;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.transaction.TransactionException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;

import static com.clinic.model.SlotPeriod.HOSPITAL_ZONE;
import static com.clinic.service.ReschedulePolicy.Rejection.*;

@Service
public class RescheduleService {
    private static final Logger log = LoggerFactory.getLogger(RescheduleService.class);
    private final AppointmentMapper appointments;
    private final ClinicSlotMapper slots;
    private final PatientMapper patients;
    private final WaitlistMapper entries;
    private final WaitlistService waitlist;
    private final RescheduleMapper records;
    private final Clock clock;
    private final boolean confirmation;
    private final boolean writesEnabled;
    private final TransactionTemplate write;

    public RescheduleService(AppointmentMapper appointments, ClinicSlotMapper slots, PatientMapper patients,
                             WaitlistMapper entries, WaitlistService waitlist, RescheduleMapper records,
                             Clock clock, PlatformTransactionManager manager,
                             @Value("${clinic.booking.confirmation-enabled}") boolean confirmation,
                             @Value("${clinic.reschedule.write-enabled}") boolean writesEnabled) {
        this.appointments = appointments;
        this.slots = slots;
        this.patients = patients;
        this.entries = entries;
        this.waitlist = waitlist;
        this.records = records;
        this.clock = clock;
        this.confirmation = confirmation;
        this.writesEnabled = writesEnabled;
        write = new TransactionTemplate(manager);
        write.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), HOSPITAL_ZONE).truncatedTo(ChronoUnit.MICROS);
    }

    private Appointment owned(long owner, long id) {
        var row = appointments.findByOwner(id, owner);
        if (row == null || !patients.isOwnedBy(row.patientId(), owner))
            throw new ApiException(HttpStatus.NOT_FOUND, "预约不存在");
        return row;
    }

    private boolean eligible(Appointment row, ClinicSlot slot, LocalDateTime at) {
        return "BOOKED".equals(row.status()) && row.queue() == null && row.attendance() == null
                && slot != null && !row.ended() && slot.openBeforeStart(at.atZone(HOSPITAL_ZONE).toInstant());
    }

    public List<RescheduleOption> options(long owner, long id) {
        var row = owned(owner, id);
        var slot = slots.findById(row.slotId());
        var at = now();
        if (!eligible(row, slot, at)) throw new ApiException(HttpStatus.CONFLICT, SOURCE_INELIGIBLE.message);
        return slots.alternatives(slot.doctorId(), slot.id(), row.patientId(), at.toLocalDate()).stream()
                .filter(s -> at.isBefore(s.startsAt().toLocalDateTime())).map(RescheduleOption::of).toList();
    }

    static Decision bound(Decision result, long source, long target) {
        if (result != null && (result.sourceAppointmentId() != source || result.targetSlotId() != target))
            throw new ApiException(HttpStatus.CONFLICT, "该改签请求已用于其他预约或排班");
        return result;
    }

    public Decision submit(long owner, long id, long target, String key) {
        long source = owned(owner, id).slotId();
        var prior = bound(records.find(owner, key), id, target);
        if (prior != null) return prior;
        if (!writesEnabled) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "改签暂时停用，请稍后核实");
        long start = System.nanoTime();
        try {
            return write.execute(tx -> decide(owner, id, source, target, key));
        } catch (ApiException denied) {
            throw denied;
        } catch (RuntimeException failure) {
            // 事务模板已结束，必须在新的会话找已提交赢家。唯一键冲突本身不能证明成功。
            int number = 0;
            for (Throwable t = failure; t != null; t = t.getCause()) {
                if (t instanceof java.sql.SQLException sql) number = sql.getErrorCode();
            }
            log.warn("改签事务 {} {} mysql={} elapsedMs={}", Integer.toHexString(key.hashCode()),
                    failure.getClass().getSimpleName(), number, (System.nanoTime()-start)/1_000_000);
            try {
                var winner = bound(records.find(owner, key), id, target);
                if (winner != null) return winner;
            } catch (DataAccessException unavailable) {
                throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "改签结果待核实");
            }
            boolean temporary = failure instanceof TransientDataAccessException
                    || failure instanceof TransactionException || number == 1213 || number == 1205;
            throw new ApiException(temporary ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.INTERNAL_SERVER_ERROR,
                    "改签结果待核实");
        }
    }

    private Decision decide(long owner, long id, long source, long target, String key) {
        boolean missing = false;
        for (long slot : ReschedulePolicy.order(source, target)) {
            if (slots.lockById(slot) == null) {
                require(slot != source);
                missing = true;
            }
        }
        var row = owned(owner, id);
        require(row.slotId() == source);
        var prior = bound(records.find(owner, key), id, target);
        if (prior != null) return prior;
        var from = slots.findById(source);
        var to = missing ? null : slots.findById(target);
        boolean closed = to != null && slots.closed(target);
        boolean occupied = to != null && entries.occupied(target, row.patientId());
        var at = now();
        Rejection failure = null;
        if (!eligible(row, from, at)) failure = SOURCE_INELIGIBLE;
        else if (source == target) failure = SAME_SLOT;
        else if (to == null) failure = TARGET_NOT_FOUND;
        else if (from.doctorId() != to.doctorId()) failure = DIFFERENT_DOCTOR;
        else if (closed || !to.openBeforeStart(at.atZone(HOSPITAL_ZONE).toInstant())) failure = TARGET_UNAVAILABLE;
        else if (occupied) failure = ALREADY_OCCUPIED;
        else if (to.remaining() < 1) failure = TARGET_FULL;

        // 明确拒绝正常提交快照。首次业务写入后不再走拒绝分支。
        Decision decision;
        if (failure != null) {
            decision = new Decision(owner, key, id, target, "REJECTED", null,
                    failure.name(), failure.http(), failure.message, at);
        } else {
            long next = transfer(owner, row, to, key, at);
            decision = new Decision(owner, key, id, target, "SUCCEEDED", next, null, null, null, at);
        }
        require(records.append(decision) == 1);
        return decision;
    }

    private long transfer(long owner, Appointment row, ClinicSlot to, String key, LocalDateTime at) {
        require(slots.takeOne(to.id(), at, SlotPeriod.AM.startTime(), SlotPeriod.PM.startTime()) == 1);
        var internal = ReschedulePolicy.internalKey(key);
        var deadline = confirmation ? AppointmentService.deadline(at, to.startsAt().toLocalDateTime()) : null;
        require(appointments.insert(owner, row.patientId(), to.id(), internal,
                confirmation ? "PENDING" : "BOOKED", deadline) == 1);
        var next = appointments.findByRequest(owner, internal);
        require(next != null && next.slotId() == to.id() && next.patientId() == row.patientId());
        if (confirmation) {
            var check = now();
            require(ReschedulePolicy.before(check, row.startsAt().toLocalDateTime(), deadline));
            require(appointments.confirm(next.id(), check) == 1);
            next = appointments.findByOwner(next.id(), owner);
        }
        require("BOOKED".equals(next.status()));
        require(appointments.cancelForMove(row.id(), owner, row.patientId(), row.slotId(), at) == 1);
        waitlist.release(row.slotId(), row.id(), "CANCELLED", at, entries.expectedTransition(row.id()));
        return next.id();
    }

    private static void require(boolean ok) {
        if (!ok) throw new IllegalStateException("改签写入未完成");
    }
}

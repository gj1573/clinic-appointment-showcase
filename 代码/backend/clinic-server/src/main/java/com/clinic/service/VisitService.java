package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.mapper.AppointmentMapper;
import com.clinic.mapper.ClinicSlotMapper;
import com.clinic.mapper.VisitMapper;
import com.clinic.mapper.VisitMapper.Operation;
import com.clinic.model.Appointment;
import com.clinic.model.ClinicSlot;
import com.clinic.model.SlotPeriod;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import java.util.function.Supplier;

@Service
public class VisitService {
    private final AppointmentMapper appointments;
    private final ClinicSlotMapper slots;
    private final VisitMapper visits;
    private final ApplicationEventPublisher events;
    private final VisitQueueCache cache;
    private final Clock clock;
    private final TransactionTemplate transaction;

    public VisitService(AppointmentMapper appointments, ClinicSlotMapper slots, VisitMapper visits,
                        Clock clock, PlatformTransactionManager manager, ApplicationEventPublisher events,
                        VisitQueueCache cache) {
        this.cache = cache;
        this.events = events;
        this.appointments = appointments;
        this.slots = slots;
        this.visits = visits;
        this.clock = clock;
        transaction = new TransactionTemplate(manager);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    public record QueueView(Appointment current, List<Appointment> waiting, List<Appointment> missed) {}

    public Appointment detail(long owner, long id) {
        return owned(appointments.findByOwner(id, owner)).asOf(clock.instant());
    }

    public QueueView queue(long doctor, long slot) {
        owned(slots.findOwned(slot, doctor));
        Appointment current = null;
        List<Appointment> waiting = new ArrayList<>();
        List<Appointment> missed = new ArrayList<>();
        var now = clock.instant();
        for (Appointment item : appointments.activeQueue(doctor, slot)) {
            Appointment row = item.asOf(now);
            switch (row.queue().status()) {
                case "WAITING" -> waiting.add(row);
                case "MISSED" -> missed.add(row);
                case "CALLED", "IN_SERVICE" -> current = row;
            }
        }
        missed.sort(VisitQueueCache.ORDER);
        return new QueueView(current, cache.order(slot, waiting), missed);
    }

    public Appointment checkIn(long owner, long id) {
        return change(() -> detail(owner, id), row -> {
            if (row.queue() != null) return row;
            if (row.ended()) throw conflict("该排班已收诊");
            if (!"BOOKED".equals(row.status())) throw conflict("仅已预约的记录可以签到");
            visits.checkIn(row.slotId(), id, openTime(clock, row.date(), row.period()));
            return detail(owner, id);
        });
    }

    public Appointment callNext(long doctor, long slot, String key) {
        owned(slots.findOwned(slot, doctor));
        try {
            Appointment result = transaction.execute(tx -> {
                owned(slots.lockById(slot));
                ClinicSlot schedule = owned(slots.findOwned(slot, doctor));
                Operation previous = visits.doctorRequest(doctor, key);
                if (previous != null) {
                    if (!"CALL_NEXT".equals(previous.action()) || previous.slotId() != slot) throw keyConflict();
                    return owned(appointments.findByDoctor(previous.appointmentId(), doctor)).asOf(clock.instant());
                }
                if (slots.closed(slot)) throw conflict("该排班已收诊");
                LocalDateTime now = openTime(clock, schedule.date(), schedule.period());
                if (visits.current(slot) != null) throw conflict("请先完成当前患者的就诊");
                Long id = visits.head(slot);
                if (id == null) throw conflict("暂无等待叫号的患者");
                if (visits.call(id, now) != 1) throw conflict("候诊状态已变化，请刷新后重试");
                Appointment called = owned(appointments.findByDoctor(id, doctor));
                changed(called);
                visits.record(doctor, null, key, new Operation("CALL_NEXT", slot, id, called.queue().round()), now);
                return called;
            });
            cache.rebuild(slot);
            return result;
        } catch (DuplicateKeyException duplicate) {
            // 同一排班已串行化，跨排班抢占同一请求键时回滚整个操作。
            if (visits.doctorRequest(doctor, key) != null) throw keyConflict();
            throw duplicate;
        }
    }

    private static ApiException keyConflict() {
        return conflict("同一请求键不能用于其他操作、目标或轮次");
    }

    public Appointment miss(long doctor, long id, String key, int round) {
        return roundChange(() -> appointments.findByDoctor(id, doctor), doctor, null, key, round);
    }

    public Appointment requeue(long owner, long id, String key, int round) {
        return roundChange(() -> appointments.findByOwner(id, owner), null, owner, key, round);
    }

    private Appointment roundChange(Supplier<Appointment> find, Long doctor, Long owner, String key, int round) {
        boolean miss = doctor != null;
        Supplier<Operation> lookup = () -> miss ? visits.doctorRequest(doctor, key) : visits.userRequest(owner, key);
        try {
            return change(find, row -> {
                Operation op = new Operation(miss ? "MISS" : "REQUEUE", row.slotId(), row.id(), round);
                Operation previous = lookup.get();
                if (previous != null) {
                    if (!op.equals(previous)) throw keyConflict();
                    return row;
                }
                requireState(row, "BOOKED", miss ? "CALLED" : "MISSED",
                        miss ? "仅已叫号的患者可以标记过号" : "仅过号后可以重新排队");
                requireRound(row, round);
                if (row.ended()) throw conflict("该排班已收诊");
                LocalDateTime now = openTime(clock, row.date(), row.period());
                int changed = miss ? visits.miss(row.id(), round)
                        : visits.requeue(row.id(), round, visits.nextSequence(row.slotId()));
                if (changed != 1) throw conflict("候诊状态已变化，请刷新后重试");
                visits.record(doctor, owner, key, op, now);
                return owned(find.get());
            });
        } catch (DuplicateKeyException duplicate) {
            if (lookup.get() != null) throw keyConflict();
            throw duplicate;
        }
    }

    static void requireRound(Appointment row, Integer round) {
        if (round == null) throw new ApiException(HttpStatus.BAD_REQUEST, "请提供当前候诊轮次");
        if (row.queue() == null || row.queue().round() != round) throw conflict("候诊轮次已变化，请刷新后重试");
    }

    public Appointment see(long doctor, long id, Integer round) {
        return change(() -> appointments.findByDoctor(id, doctor), row -> {
            if ("SEEN".equals(row.status())) return row;
            if (row.ended()) throw conflict("该排班已收诊");
            requireRound(row, round);
            requireState(row, "BOOKED", "CALLED", "请先按候诊顺序叫号");
            LocalDateTime now = openTime(clock, row.date(), row.period());
            if (appointments.startVisit(id) != 1 || visits.start(id, round, now) != 1) {
                throw conflict("接诊状态已变化，请刷新后重试");
            }
            return owned(appointments.findByDoctor(id, doctor));
        });
    }

    public Appointment complete(long doctor, long id) {
        return change(() -> appointments.findByDoctor(id, doctor), row -> {
            if (row.queue() != null && "COMPLETED".equals(row.queue().status())) return row;
            requireState(row, "SEEN", "IN_SERVICE", "请先开始接诊");
            LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
            if (visits.complete(id, now) != 1) {
                throw conflict("就诊状态已变化，请刷新后重试");
            }
            return owned(appointments.findByDoctor(id, doctor));
        });
    }

    public Appointment review(long doctor, long id, String note) {
        return change(() -> appointments.findByDoctor(id, doctor), row -> {
            if ("REVIEWED".equals(row.attendance()) && note.equals(appointments.reviewNote(id, doctor))) {
                return row;
            }
            if (!"REVIEW_REQUIRED".equals(row.attendance()) || appointments.review(id, doctor, note,
                    LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE)) != 1) {
                throw conflict("仅可核对待核对的预约，已提交的核对结果不能修改");
            }
            return owned(appointments.findByDoctor(id, doctor));
        });
    }

    // 初查在事务外，避免锁内命中 MyBatis 一级缓存。锁定排班后复核归属与状态。
    private Appointment change(Supplier<Appointment> find, Function<Appointment, Appointment> action) {
        Appointment initial = owned(find.get());
        Appointment result = transaction.execute(tx -> {
            owned(slots.lockById(initial.slotId()));
            Appointment before = owned(find.get());
            Appointment after = action.apply(before);
            if (!before.equals(after)) changed(after);
            return after.asOf(clock.instant());
        });
        cache.rebuild(initial.slotId());
        return result;
    }

    private void changed(Appointment row) {
        visits.advanceVersion(row.slotId());
        events.publishEvent(new VisitSocket.Change(row.id(), row.slotId(),
                visits.version(row.slotId()), visits.audience(row.id())));
    }

    static LocalDateTime openTime(Clock clock, LocalDate date, SlotPeriod period) {
        LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
        if (now.isBefore(period.startsAt(date).toLocalDateTime())) {
            throw conflict("请在排班开诊后操作");
        }
        if (!now.isBefore(period.endsAt(date).toLocalDateTime())) throw conflict("该排班已收诊");
        return now;
    }

    static void requireState(Appointment row, String status, String progress, String message) {
        if (!status.equals(row.status()) || row.queue() == null || !progress.equals(row.queue().status())) {
            throw conflict(message);
        }
    }

    private static <T> T owned(T value) {
        if (value == null) throw new ApiException(HttpStatus.NOT_FOUND, "预约或排班不存在");
        return value;
    }

    private static ApiException conflict(String message) {
        return new ApiException(HttpStatus.CONFLICT, message);
    }
}

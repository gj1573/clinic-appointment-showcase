package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.mapper.AppointmentMapper;
import com.clinic.mapper.ClinicSlotMapper;
import com.clinic.mapper.VisitMapper;
import com.clinic.model.Appointment;
import com.clinic.model.ClinicSlot;
import com.clinic.model.SlotPeriod;
import org.springframework.dao.DuplicateKeyException;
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
    private final Clock clock;
    private final TransactionTemplate transaction;

    public VisitService(AppointmentMapper appointments, ClinicSlotMapper slots, VisitMapper visits,
                        Clock clock, PlatformTransactionManager manager) {
        this.appointments = appointments;
        this.slots = slots;
        this.visits = visits;
        this.clock = clock;
        transaction = new TransactionTemplate(manager);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    public record QueueView(Appointment current, List<Appointment> waiting, List<Appointment> missed) {}

    public Appointment detail(long owner, long id) {
        return owned(appointments.findByOwner(id, owner));
    }

    public QueueView queue(long doctor, long slot) {
        owned(slots.findOwned(slot, doctor));
        Appointment current = null;
        List<Appointment> waiting = new ArrayList<>();
        for (Appointment row : appointments.activeQueue(doctor, slot)) {
            if ("WAITING".equals(row.queue().status())) waiting.add(row);
            else current = row;
        }
        return new QueueView(current, waiting, List.of());
    }

    public Appointment checkIn(long owner, long id) {
        return change(() -> detail(owner, id), row -> {
            if (row.queue() != null) return row;
            if (!"BOOKED".equals(row.status())) throw conflict("仅已预约的记录可以签到");
            visits.checkIn(row.slotId(), id, openTime(clock, row.date(), row.period()));
            return detail(owner, id);
        });
    }

    public Appointment callNext(long doctor, long slot, String key) {
        owned(slots.findOwned(slot, doctor));
        try {
            return transaction.execute(tx -> {
                owned(slots.lockById(slot));
                ClinicSlot schedule = owned(slots.findOwned(slot, doctor));
                Long previous = visits.called(doctor, key);
                if (previous != null) return replay(doctor, slot, previous);
                LocalDateTime now = openTime(clock, schedule.date(), schedule.period());
                if (visits.current(slot) != null) throw conflict("请先完成当前患者的就诊");
                Long id = visits.head(slot);
                if (id == null) throw conflict("暂无等待叫号的患者");
                if (visits.call(id, now) != 1) throw conflict("候诊状态已变化，请刷新后重试");
                visits.record(doctor, key, slot, id, now);
                return owned(appointments.findByDoctor(id, doctor));
            });
        } catch (DuplicateKeyException duplicate) {
            // 同一医生在不同排班并发复用同一键时，先整体回滚，再核对获胜请求。
            Long previous = visits.called(doctor, key);
            if (previous == null) throw duplicate;
            return replay(doctor, slot, previous);
        }
    }

    private Appointment replay(long doctor, long slot, long id) {
        Appointment row = owned(appointments.findByDoctor(id, doctor));
        if (row.slotId() != slot) throw conflict("同一叫号请求键不能用于不同排班");
        return row;
    }

    public Appointment see(long doctor, long id) {
        return change(() -> appointments.findByDoctor(id, doctor), row -> {
            if ("SEEN".equals(row.status())) return row;
            requireState(row, "BOOKED", "CALLED", "请先按候诊顺序叫号");
            LocalDateTime now = openTime(clock, row.date(), row.period());
            if (appointments.finishBooking(id, "SEEN") != 1 || visits.start(id, now) != 1) {
                throw conflict("接诊状态已变化，请刷新后重试");
            }
            return owned(appointments.findByDoctor(id, doctor));
        });
    }

    public Appointment complete(long doctor, long id) {
        return change(() -> appointments.findByDoctor(id, doctor), row -> {
            if (row.queue() != null && "COMPLETED".equals(row.queue().status())) return row;
            requireState(row, "SEEN", "IN_SERVICE", "请先开始接诊");
            if (visits.complete(id, openTime(clock, row.date(), row.period())) != 1) {
                throw conflict("就诊状态已变化，请刷新后重试");
            }
            return owned(appointments.findByDoctor(id, doctor));
        });
    }

    // 初查在事务外，避免锁内命中 MyBatis 一级缓存。锁定排班后复核归属与状态。
    private Appointment change(Supplier<Appointment> find, Function<Appointment, Appointment> action) {
        Appointment initial = owned(find.get());
        return transaction.execute(tx -> {
            owned(slots.lockById(initial.slotId()));
            return action.apply(owned(find.get()));
        });
    }

    static LocalDateTime openTime(Clock clock, LocalDate date, SlotPeriod period) {
        LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
        if (!now.toLocalDate().equals(date) || now.toLocalTime().isBefore(period.startTime())) {
            throw conflict("请在排班当天开诊后操作");
        }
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

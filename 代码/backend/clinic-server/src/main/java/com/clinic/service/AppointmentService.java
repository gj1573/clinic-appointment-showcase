package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.common.ClinicDate;
import com.clinic.mapper.AppointmentMapper;
import com.clinic.mapper.ClinicSlotMapper;
import com.clinic.mapper.PatientMapper;
import com.clinic.model.Appointment;
import com.clinic.model.SlotPeriod;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import java.util.function.Supplier;

@Service
public class AppointmentService {
    private final AppointmentMapper appointments;
    private final PatientMapper patients;
    private final ClinicSlotMapper slots;
    private final Clock clock;
    private final BookingAdmission admission;
    private final TransactionTemplate bookingTransaction;
    private final TransactionTemplate statusTransaction;

    public AppointmentService(AppointmentMapper appointments, PatientMapper patients, ClinicSlotMapper slots,
                              Clock clock, PlatformTransactionManager transactionManager, BookingAdmission admission) {
        this.appointments = appointments;
        this.patients = patients;
        this.slots = slots;
        this.clock = clock;
        this.admission = admission;
        this.bookingTransaction = new TransactionTemplate(transactionManager);
        this.statusTransaction = new TransactionTemplate(transactionManager);
        this.statusTransaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    public List<Appointment> list(long ownerUserId) {
        return appointments.listByOwner(ownerUserId);
    }

    public List<Appointment> listForDoctor(long doctorId, String date) {
        return appointments.listByDoctor(doctorId, ClinicDate.parse(date));
    }

    public Appointment cancel(long ownerUserId, long id) {
        return finish(() -> appointments.findByOwner(id, ownerUserId), "CANCELLED");
    }

    public Appointment see(long doctorId, long id) {
        return finish(() -> appointments.findByDoctor(id, doctorId), "SEEN");
    }

    private Appointment finish(Supplier<Appointment> findOwned, String target) {
        Appointment owned = requireOwned(findOwned.get());
        return statusTransaction.execute(transaction -> {
            // Match booking's slot-before-appointment lock order, including when the active key changes.
            if (slots.lockById(owned.slotId()) == null) {
                throw new ApiException(HttpStatus.NOT_FOUND, "预约不存在");
            }
            Appointment current = requireOwned(findOwned.get());
            if (target.equals(current.status())) return current;
            if (!"BOOKED".equals(current.status())) return finishedResult(current, target);

            LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
            boolean started = !now.isBefore(current.date().atTime(current.period().startTime()));
            boolean cancelling = "CANCELLED".equals(target);
            if (cancelling && started) {
                throw new ApiException(HttpStatus.CONFLICT, "该时段已开始，无法取消预约");
            }
            if (!cancelling && (!started || !now.toLocalDate().equals(current.date()))) {
                throw new ApiException(HttpStatus.CONFLICT, "只能在排班当天且时段开始后确认接诊");
            }

            int changed = appointments.finishBooking(current.id(), target);
            if (changed == 1 && cancelling && slots.returnOne(current.slotId()) != 1) {
                throw new IllegalStateException("取消预约后无法回补排班余号 " + current.slotId());
            }
            // The update clears MyBatis's session cache. READ COMMITTED also sees a winning write
            // when the conditional update matched zero rows.
            return finishedResult(requireOwned(findOwned.get()), target);
        });
    }

    private static Appointment requireOwned(Appointment appointment) {
        if (appointment == null) throw new ApiException(HttpStatus.NOT_FOUND, "预约不存在");
        return appointment;
    }

    private static Appointment finishedResult(Appointment current, String target) {
        if (target.equals(current.status())) return current;
        throw new ApiException(HttpStatus.CONFLICT, switch (current.status()) {
            case "CANCELLED" -> "预约已取消";
            case "SEEN" -> "预约已接诊";
            default -> "预约状态已变化，请刷新后重试";
        });
    }

    public Appointment book(long ownerUserId, long patientId, long slotId, String requestId) {
        if (!patients.isOwnedBy(patientId, ownerUserId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "就诊人不存在");
        }
        Appointment previous = appointments.findByRequest(ownerUserId, requestId);
        if (previous != null) return replay(previous, patientId, slotId);

        return admission.execute(slotId, () -> createBooking(ownerUserId, patientId, slotId, requestId), () -> {
            // A concurrent attempt may have committed after the initial lookup.
            Appointment committed = appointments.findByRequest(ownerUserId, requestId);
            if (committed != null) return replay(committed, patientId, slotId);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "挂号请求较多，请稍后重试");
        });
    }

    private Appointment createBooking(long ownerUserId, long patientId, long slotId, String requestId) {
        try {
            return bookingTransaction.execute(transaction -> {
                // Lock the parent row before the insert acquires its foreign key lock.
                if (slots.lockById(slotId) == null) {
                    throw new ApiException(HttpStatus.NOT_FOUND, "排班不存在");
                }
                appointments.insert(ownerUserId, patientId, slotId, requestId);
                LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
                if (slots.takeOne(slotId, now, SlotPeriod.AM.startTime(), SlotPeriod.PM.startTime()) != 1) {
                    throw new ApiException(HttpStatus.CONFLICT, "该排班已约满或已开始，请重新选择");
                }
                return appointments.findByRequest(ownerUserId, requestId);
            });
        } catch (DuplicateKeyException exception) {
            // TransactionTemplate has rolled back, so this query can see the committed winner.
            Appointment committed = appointments.findByRequest(ownerUserId, requestId);
            if (committed != null) return replay(committed, patientId, slotId);
            throw new ApiException(HttpStatus.CONFLICT, "该就诊人已有此排班的预约");
        }
    }

    private static Appointment replay(Appointment appointment, long patientId, long slotId) {
        if (appointment.patientId() != patientId || appointment.slotId() != slotId) {
            throw new ApiException(HttpStatus.CONFLICT, "同一请求键不能用于不同的预约");
        }
        return appointment;
    }
}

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

/**
 * 负责挂号和预约状态转换。MySQL 事务维护余号与预约记录的一致性，
 * Redis 只控制同一排班有多少新请求可以同时进入挂号事务。
 */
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
        // 先做归属校验，再锁排班。拿到锁后重新读取，等待期间状态可能已经变化。
        Appointment owned = requireOwned(findOwned.get());
        return statusTransaction.execute(transaction -> {
            // 挂号、取消和接诊统一先锁排班，再写预约，避免彼此以相反顺序争锁。
            if (slots.lockById(owned.slotId()) == null) {
                throw new ApiException(HttpStatus.NOT_FOUND, "预约不存在");
            }
            Appointment current = requireOwned(findOwned.get());
            // 已达到调用方想要的终态可以直接返回，包括重复取消或接诊。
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
            // 只有本次成功取消的一方才补回余号。回补异常会使状态更新一并回滚。
            if (changed == 1 && cancelling && slots.returnOne(current.slotId()) != 1) {
                throw new IllegalStateException("取消预约后无法回补排班余号 " + current.slotId());
            }
            // UPDATE 清除 MyBatis 会话缓存。使用 READ COMMITTED 可以在更新 0 行时读到最新已提交状态。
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
        // 客户端可能没收到已成功的响应。已提交的请求直接返回原预约，省去再次获取 Redis 许可。
        Appointment previous = appointments.findByRequest(ownerUserId, requestId);
        if (previous != null) return replay(previous, patientId, slotId);

        return admission.execute(slotId, () -> createBooking(ownerUserId, patientId, slotId, requestId), () -> {
            // 初查到 Redis 拒绝之间，另一个使用同一键的请求可能已经提交。
            Appointment committed = appointments.findByRequest(ownerUserId, requestId);
            if (committed != null) return replay(committed, patientId, slotId);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "挂号请求较多，请稍后重试");
        });
    }

    private Appointment createBooking(long ownerUserId, long patientId, long slotId, String requestId) {
        try {
            return bookingTransaction.execute(transaction -> {
                // 先对排班父行加排他锁，避免并发插入预约后再升级各自持有的外键共享锁。
                if (slots.lockById(slotId) == null) {
                    throw new ApiException(HttpStatus.NOT_FOUND, "排班不存在");
                }
                appointments.insert(ownerUserId, patientId, slotId, requestId);
                // 扣号条件不满足时抛异常，让前面插入的预约随事务回滚。
                LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), SlotPeriod.HOSPITAL_ZONE);
                if (slots.takeOne(slotId, now, SlotPeriod.AM.startTime(), SlotPeriod.PM.startTime()) != 1) {
                    throw new ApiException(HttpStatus.CONFLICT, "该排班已约满或已开始，请重新选择");
                }
                return appointments.findByRequest(ownerUserId, requestId);
            });
        } catch (DuplicateKeyException exception) {
            // 在事务回滚后查询。相同请求键已有记录时按幂等规则返回，否则属于同就诊人重复挂号。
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

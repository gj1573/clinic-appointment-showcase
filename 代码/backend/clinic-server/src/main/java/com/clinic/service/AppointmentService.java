package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.common.ClinicDate;
import com.clinic.mapper.AppointmentMapper;
import com.clinic.mapper.ClinicSlotMapper;
import com.clinic.mapper.PatientMapper;
import com.clinic.model.Appointment;
import com.clinic.model.SlotPeriod;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;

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
    private final WaitlistService waitlist;
    private final boolean confirmationEnabled;
    private final TransactionTemplate bookingTransaction;
    private final TransactionTemplate statusTransaction;

    public AppointmentService(AppointmentMapper appointments, PatientMapper patients, ClinicSlotMapper slots,
                              Clock clock, PlatformTransactionManager transactionManager, BookingAdmission admission,
                              WaitlistService waitlist,
                              @Value("${clinic.booking.confirmation-enabled}") boolean confirmationEnabled) {
        this.waitlist = waitlist;
        this.confirmationEnabled = confirmationEnabled;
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
        return atHospitalTime(appointments.listByOwner(ownerUserId));
    }

    public List<Appointment> listForDoctor(long doctorId, String date) {
        return atHospitalTime(appointments.listByDoctor(doctorId, ClinicDate.parse(date)));
    }

    private List<Appointment> atHospitalTime(List<Appointment> rows) {
        var now = clock.instant();
        return rows.stream().map(row -> row.asOf(now)).toList();
    }

    public Appointment confirm(long ownerUserId, long id) {
        if (id <= 0) throw new ApiException(HttpStatus.BAD_REQUEST, "预约 ID 须为正整数");
        var owned = requireOwned(appointments.findByOwner(id, ownerUserId));
        return statusTransaction.execute(tx -> {
            if (slots.lockById(owned.slotId()) == null) {
                throw new ApiException(HttpStatus.NOT_FOUND, "预约不存在");
            }
            var current = requireOwned(appointments.findByOwner(id, ownerUserId));
            var now = clock.instant();
            if ("BOOKED".equals(current.status())) return current.asOf(now);
            if (current.awaitingConfirmation(now) && "OPEN".equals(slots.findById(current.slotId()).status())) {
                if (appointments.confirm(id, LocalDateTime.ofInstant(now, SlotPeriod.HOSPITAL_ZONE)) == 1) {
                    waitlist.confirmed(id);
                }
                // 条件更新即使未命中也要重读，已提交的确认可直接重放。
                current = requireOwned(appointments.findByOwner(id, ownerUserId));
                if ("BOOKED".equals(current.status())) return current.asOf(now);
            }
            throw new ApiException(HttpStatus.CONFLICT, "预约已超时或状态已变化，请刷新详情");
        });
    }

    public Appointment cancel(long ownerUserId, long id) {
        Appointment owned = requireOwned(appointments.findByOwner(id, ownerUserId));
        return statusTransaction.execute(transaction -> {
            // 挂号、取消和接诊统一先锁排班，再写预约，避免彼此以相反顺序争锁。
            if (slots.lockById(owned.slotId()) == null) {
                throw new ApiException(HttpStatus.NOT_FOUND, "预约不存在");
            }
            Appointment current = requireOwned(appointments.findByOwner(id, ownerUserId));
            if (!"BOOKED".equals(current.status()) && !"PENDING".equals(current.status())) return cancelResult(current);
            var now = clock.instant();
            if ("PENDING".equals(current.status()) && !current.awaitingConfirmation(now)) {
                throw new ApiException(HttpStatus.CONFLICT, "已超过确认期限，无法取消");
            }
            if (current.ended() || current.queue() != null || !now.isBefore(current.startsAt().toInstant())) {
                throw new ApiException(HttpStatus.CONFLICT, "该时段已开始，无法取消预约");
            }
            var at = LocalDateTime.ofInstant(now, SlotPeriod.HOSPITAL_ZONE);
            if (appointments.cancel(current.id(), at) == 1) {
                waitlist.release(current.slotId(), current.id(), "CANCELLED", at);
            }
            // UPDATE 清除 MyBatis 会话缓存。使用 READ COMMITTED 可以在更新 0 行时读到最新已提交状态。
            return cancelResult(requireOwned(appointments.findByOwner(id, ownerUserId)));
        });
    }

    private static Appointment requireOwned(Appointment appointment) {
        if (appointment == null) throw new ApiException(HttpStatus.NOT_FOUND, "预约不存在");
        return appointment;
    }

    private Appointment cancelResult(Appointment current) {
        if ("CANCELLED".equals(current.status())) return current.asOf(clock.instant());
        throw new ApiException(HttpStatus.CONFLICT, switch (current.status()) {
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
                var slot = slots.findById(slotId);
                if (!"OPEN".equals(slot.status())) {
                    // 首次查键后可能已有同键请求提交，随后整场停诊。
                    Appointment committed = appointments.findByRequest(ownerUserId, requestId);
                    if (committed != null) return replay(committed, patientId, slotId);
                    throw new ApiException(HttpStatus.CONFLICT, "该排班已停诊，请重新选号");
                }
                var instant = clock.instant();
                LocalDateTime now = LocalDateTime.ofInstant(instant, SlotPeriod.HOSPITAL_ZONE);
                appointments.insert(ownerUserId, patientId, slotId, requestId,
                        confirmationEnabled ? "PENDING" : "BOOKED",
                        confirmationEnabled ? deadline(now, slot.startsAt().toLocalDateTime()) : null);
                // 扣号条件不满足时抛异常，让前面插入的预约随事务回滚。
                if (slots.takeOne(slotId, now, SlotPeriod.AM.startTime(), SlotPeriod.PM.startTime()) != 1) {
                    throw new ApiException(HttpStatus.CONFLICT, "该排班已约满或已开始，请重新选择");
                }
                return appointments.findByRequest(ownerUserId, requestId).asOf(instant);
            });
        } catch (DuplicateKeyException exception) {
            // 在事务回滚后查询。相同请求键已有记录时按幂等规则返回，否则属于同就诊人重复挂号。
            Appointment committed = appointments.findByRequest(ownerUserId, requestId);
            if (committed != null) return replay(committed, patientId, slotId);
            throw new ApiException(HttpStatus.CONFLICT, "该就诊人已有此排班的预约");
        }
    }

    static LocalDateTime deadline(LocalDateTime now, LocalDateTime startsAt) {
        var limit = now.plusMinutes(15);
        return limit.isBefore(startsAt) ? limit : startsAt;
    }

    private Appointment replay(Appointment appointment, long patientId, long slotId) {
        if (appointment.patientId() != patientId || appointment.slotId() != slotId) {
            throw new ApiException(HttpStatus.CONFLICT, "同一请求键不能用于不同的预约");
        }
        return appointment.asOf(clock.instant());
    }
}

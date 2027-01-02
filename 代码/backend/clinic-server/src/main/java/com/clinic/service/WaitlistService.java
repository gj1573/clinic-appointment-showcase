package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.mapper.*;
import com.clinic.model.ClinicSlot;
import com.clinic.model.SlotPeriod;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.List;

@Service
public class WaitlistService {
    private final WaitlistMapper entries;
    private final ClinicSlotMapper slots;
    private final PatientMapper patients;
    private final AppointmentMapper appointments;
    private final Clock clock;
    private final boolean enabled;

    public WaitlistService(WaitlistMapper entries, ClinicSlotMapper slots, PatientMapper patients,
                           AppointmentMapper appointments, Clock clock,
                           @Value("${clinic.booking.confirmation-enabled}") boolean enabled) {
        this.entries = entries;
        this.slots = slots;
        this.patients = patients;
        this.appointments = appointments;
        this.clock = clock;
        this.enabled = enabled;
    }

    public record Item(long id, long slotId, long patientId, String patientName, String doctorName,
                       LocalDate date, SlotPeriod period, String status, OffsetDateTime joinedAt,
                       Long appointmentId, OffsetDateTime expiresAt) {}

    private static OffsetDateTime hospital(LocalDateTime value) {
        return value == null ? null : value.atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime();
    }

    private Item item(WaitlistMapper.Entry e) {
        boolean elapsed = "WAITING".equals(e.status()) && !clock.instant().isBefore(e.period().startsAt(e.date()).toInstant());
        return new Item(e.id(), e.slotId(), e.patientId(), e.patientName(), e.doctorName(), e.date(), e.period(),
                elapsed ? "EXPIRED" : e.status(), hospital(e.joinedAt()), e.appointmentId(), hospital(e.expiresAt()));
    }

    public List<Item> list(long owner) {
        return entries.list(owner).stream().map(this::item).toList();
    }

    public WaitlistMapper.Counts counts(long id) {
        var slot = requireSlot(id, false);
        var counts = entries.counts(id);
        return slot.openBeforeStart(clock.instant()) ? counts : new WaitlistMapper.Counts(0, 0);
    }

    private ClinicSlot requireSlot(long id, boolean lock) {
        if (id <= 0) throw new ApiException(HttpStatus.BAD_REQUEST, "排班 ID 须为正整数");
        var slot = lock && slots.lockById(id) == null ? null : slots.findById(id);
        if (slot == null) throw new ApiException(HttpStatus.NOT_FOUND, "排班不存在");
        return slot;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Item join(long owner, long patient, long id, String key) {
        if (!patients.isOwnedBy(patient, owner)) throw new ApiException(HttpStatus.NOT_FOUND, "就诊人不存在");
        var slot = requireSlot(id, true);
        var prior = entries.byRequest(owner, key);
        if (prior != null) {
            if (prior.slotId() != id || prior.patientId() != patient) {
                throw new ApiException(HttpStatus.CONFLICT, "同一请求键不能用于不同的候补");
            }
            return item(prior);
        }
        var now = clock.instant();
        if (!enabled || !slot.openBeforeStart(now) || slots.closed(id) || slot.remaining() != 0) {
            throw new ApiException(HttpStatus.CONFLICT, "仅开放确认且未开诊的满号排班可候补，请刷新排班");
        }
        if (entries.occupied(id, patient)) throw new ApiException(HttpStatus.CONFLICT, "该就诊人已有本场预约");
        try {
            entries.join(id, owner, patient, key, LocalDateTime.ofInstant(now, SlotPeriod.HOSPITAL_ZONE));
        } catch (DuplicateKeyException duplicate) {
            throw new ApiException(HttpStatus.CONFLICT, "重复登记，请查看我的候补");
        }
        return item(entries.byRequest(owner, key));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Item cancel(long owner, long id) {
        if (id <= 0) throw new ApiException(HttpStatus.BAD_REQUEST, "候补 ID 须为正整数");
        var row = entries.owned(owner, id);
        if (row == null) throw new ApiException(HttpStatus.NOT_FOUND, "候补不存在");
        var slot = requireSlot(row.slotId(), true);
        // 锁前读取仅定位排班。用条件更新防止把刚发出的预留当作普通等待撤销。
        if (slot.openBeforeStart(clock.instant())) entries.cancel(id);
        var current = item(entries.owned(owner, id));
        if ("CANCELLED".equals(current.status())) return current;
        throw new ApiException(HttpStatus.CONFLICT, current.appointmentId() == null
                ? "候补已失效" : "已关联预约，请在预约详情中处理");
    }

    // 调用者已持有排班锁并成功结束一笔占号。旧登记沿用确认规则，即使后来关闭新登记。
    void release(long slotId, long appointmentId, String result, LocalDateTime now) {
        release(slotId, appointmentId, result, now, null);
    }

    void release(long slotId, long appointmentId, String result, LocalDateTime now, Integer expected) {
        if (expected != null && expected < 0) throw new IllegalStateException("候补来源不一致");
        int changed = entries.transition(appointmentId, result);
        if (expected != null && changed != expected) throw new IllegalStateException("原候补未按预期结束");
        var slot = slots.findById(slotId);
        if (slot.openBeforeStart(hospital(now).toInstant()) && !slots.closed(slotId)) {
            WaitlistMapper.Candidate next;
            while ((next = entries.first(slotId)) != null) {
                if (patients.isOwnedBy(next.patient(), next.owner()) && !entries.occupied(slotId, next.patient())) {
                    reserve(slot, next, now);
                    return; // 原占号直接转给下一人，不修改 remaining。
                }
                if (entries.cancel(next.id()) != 1) throw new IllegalStateException("候补状态异常");
            }
        }
        if (slots.returnOne(slotId) != 1) throw new IllegalStateException("无法回补排班余号 " + slotId);
    }

    private void reserve(ClinicSlot slot, WaitlistMapper.Candidate next, LocalDateTime now) {
        var deadline = AppointmentService.deadline(now, slot.startsAt().toLocalDateTime());
        // 与患者传入的 UUID 分离，重用预约表的账号请求键唯一约束。
        var key = "waitlist-" + next.id();
        if (appointments.insert(next.owner(), next.patient(), slot.id(), key, "PENDING", deadline) != 1)
            throw new IllegalStateException("候补占号失败");
        var booking = appointments.findByRequest(next.owner(), key);
        var content = booking.patientName() + "，" + slot.doctorName() + "的号源已为您预留。请于 "
                + deadline.format(DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss")) + " 前确认，超时自动释放。";
        if (entries.offer(next.id(), booking.id()) != 1 ||
                entries.notifyOffer(slot.id(), booking.id(), next.owner(), content, now) != 1) {
            throw new IllegalStateException("候补预留或写入通知失败");
        }
    }

    void confirmed(long id) {
        entries.transition(id, "CONFIRMED");
    }
}

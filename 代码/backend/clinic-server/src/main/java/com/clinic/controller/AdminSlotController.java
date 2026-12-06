package com.clinic.controller;

import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.ApiException;
import com.clinic.common.Result;
import com.clinic.common.StrictTextDeserializer;
import com.clinic.model.ClinicSlot;
import com.clinic.model.Doctor;
import com.clinic.service.ClinicSlotService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** 管理员排班接口。提供医生选项、按日期查排班，以及发布排班。 */
@RestController
@RequestMapping("/api/admin")
@RequireRole(Identity.Role.ADMIN)
public class AdminSlotController {
    private final ClinicSlotService slots;

    public AdminSlotController(ClinicSlotService slots) {
        this.slots = slots;
    }

    @GetMapping("/doctors")
    public Result<List<Doctor>> doctors() {
        return Result.success(slots.listDoctors());
    }

    @PostMapping("/slots")
    public Result<ClinicSlot> publish(@RequestBody PublishInput body) {
        long doctorId = positiveInteger(body.doctorId(), Long.MAX_VALUE, "医生 ID 须为正整数");
        int capacity = (int) positiveInteger(body.capacity(), Integer.MAX_VALUE, "容量须为正整数且不超过 2147483647");
        return Result.success(slots.publish(doctorId, body.date(), body.period(), capacity));
    }

    @GetMapping("/slots")
    public Result<List<ClinicSlot>> list(@RequestParam("date") String date) {
        return Result.success(slots.listAdminSlots(date));
    }

    // 先检查原始 JSON 数值类型和范围，再交给 Service 校验业务规则。
    private static long positiveInteger(JsonNode value, long maximum, String message) {
        if (value != null && value.isIntegralNumber() && value.canConvertToLong()) {
            long number = value.longValue();
            if (number > 0 && number <= maximum) return number;
        }
        throw new ApiException(HttpStatus.BAD_REQUEST, message);
    }

    public record PublishInput(JsonNode doctorId,
                               @JsonDeserialize(using = StrictTextDeserializer.class) String date,
                               @JsonDeserialize(using = StrictTextDeserializer.class) String period,
                               JsonNode capacity) {
    }
}

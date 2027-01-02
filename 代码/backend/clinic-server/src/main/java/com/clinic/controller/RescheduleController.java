package com.clinic.controller;

import com.clinic.auth.AuthInterceptor;
import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.ApiException;
import com.clinic.common.RequestKey;
import com.clinic.common.Result;
import com.clinic.service.RescheduleReadService;
import com.clinic.service.RescheduleService;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import javax.servlet.http.HttpServletResponse;

@RestController
@RequestMapping("/api/user")
@RequireRole(Identity.Role.PATIENT)
public class RescheduleController {
    private final RescheduleService service;
    private final RescheduleReadService read;

    public RescheduleController(RescheduleService service, RescheduleReadService read) {
        this.service = service;
        this.read = read;
    }

    @ModelAttribute
    public void noStore(HttpServletResponse response) {
        response.setHeader("Cache-Control", "private, no-store");
    }

    private static long positive(long value) {
        if (value <= 0) throw new ApiException(HttpStatus.BAD_REQUEST, "编号须为正整数");
        return value;
    }

    @GetMapping("/appointments/{id}/reschedule-options")
    public Result<?> options(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity user,
                             @PathVariable("id") long id) {
        return Result.success(service.options(user.id(), positive(id)));
    }

    @GetMapping("/reschedules")
    public Result<?> history(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity user) {
        return Result.success(read.history(user.id()));
    }

    @GetMapping("/reschedules/requests/{requestId}")
    public Result<?> lookup(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity user,
                            @PathVariable("requestId") String key,
                            @RequestParam("sourceAppointmentId") long source,
                            @RequestParam("targetSlotId") long target) {
        return Result.success(read.lookup(user.id(), positive(source), positive(target), RequestKey.parse(key)));
    }

    @PostMapping("/appointments/{id}/reschedule")
    public Result<?> submit(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity user,
                            @PathVariable("id") long id, @RequestBody JsonNode body) {
        var slot = body.path("targetSlotId");
        if (!body.isObject() || body.size()!=2 || !slot.isIntegralNumber() || !slot.canConvertToLong())
            throw new ApiException(HttpStatus.BAD_REQUEST, "请提交目标排班号和请求键");
        var result = service.submit(user.id(), positive(id), positive(slot.longValue()),
                RequestKey.parse(body.path("requestId").textValue()));
        return Result.success(read.response(result));
    }
}

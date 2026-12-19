package com.clinic.controller;

import com.clinic.auth.AuthInterceptor;
import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.ApiException;
import com.clinic.common.Result;
import com.clinic.service.NotificationService;
import com.clinic.service.SuspensionService;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api")
public class SuspensionController {
    private final SuspensionService suspensions;
    private final NotificationService notifications;

    public SuspensionController(SuspensionService suspensions, NotificationService notifications) {
        this.suspensions = suspensions;
        this.notifications = notifications;
    }

    @GetMapping("/admin/slots/{slotId}/suspension")
    @RequireRole(Identity.Role.ADMIN)
    public Result<SuspensionService.Summary> summary(@PathVariable("slotId") long id) {
        return Result.success(suspensions.summary(id));
    }

    @PostMapping("/admin/slots/{slotId}/suspend")
    @RequireRole(Identity.Role.ADMIN)
    public Result<SuspensionService.Summary> suspend(@PathVariable("slotId") long id,
            @RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity, @RequestBody JsonNode body) {
        if (body.size() != 1 || !body.path("reason").isTextual()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "请仅提交文本格式的停诊原因");
        }
        return Result.success(suspensions.suspend(id, identity.id(), body.get("reason").textValue()));
    }

    @PostMapping("/admin/slots/{slotId}/suspension/retry")
    @RequireRole(Identity.Role.ADMIN)
    public Result<Integer> retry(@PathVariable("slotId") long id) {
        return Result.success(suspensions.retry(id));
    }

    @GetMapping("/user/notifications")
    @RequireRole(Identity.Role.PATIENT)
    public Result<List<NotificationService.Letter>> inbox(
            @RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity) {
        return Result.success(notifications.inbox(identity.id()));
    }
}

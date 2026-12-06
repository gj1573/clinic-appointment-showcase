package com.clinic.model;

/** 供管理员发布排班时选择的医生信息，包含医生所属科室。 */
public record Doctor(long id, String name, long departmentId, String departmentName) {
}

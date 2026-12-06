package com.clinic.model;

public record StaffAccount(long id, String passwordHash, StaffRole role, String name, boolean demoAccount) {
}

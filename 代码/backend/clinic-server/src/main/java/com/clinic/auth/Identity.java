package com.clinic.auth;

public record Identity(long id, Role role) {
    public enum Role {
        PATIENT, ADMIN, DOCTOR
    }
}

CREATE DATABASE IF NOT EXISTS clinic_appointment
    CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE clinic_appointment;

CREATE TABLE IF NOT EXISTS user_account (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    openid VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS patient_profile (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    owner_user_id BIGINT NOT NULL,
    display_name VARCHAR(30) NOT NULL,
    INDEX idx_patient_owner (owner_user_id, id),
    CONSTRAINT fk_patient_owner FOREIGN KEY (owner_user_id) REFERENCES user_account (id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS department (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(40) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS staff (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    password_hash VARCHAR(60) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    role ENUM('ADMIN', 'DOCTOR') NOT NULL,
    name VARCHAR(40) NOT NULL,
    department_id BIGINT,
    demo_account BOOLEAN NOT NULL DEFAULT FALSE,
    CONSTRAINT fk_staff_department FOREIGN KEY (department_id) REFERENCES department (id),
    CONSTRAINT chk_doctor_department CHECK (role <> 'DOCTOR' OR department_id IS NOT NULL)
) ENGINE=InnoDB;

INSERT INTO department (name) VALUES ('内科'), ('外科')
ON DUPLICATE KEY UPDATE name = department.name;

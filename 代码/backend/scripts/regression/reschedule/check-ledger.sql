-- 仅由 W 组启动器核账，按独立业务维度分别输出异常数。
SELECT COUNT(*) FROM clinic_slot s
 WHERE s.remaining NOT BETWEEN 0 AND s.capacity
    OR s.capacity-s.remaining<>(SELECT COUNT(*) FROM appointment a WHERE a.slot_id=s.id AND a.status IN ('BOOKED','PENDING','SEEN'));

SELECT COUNT(*) FROM appointment_reschedule r
 JOIN appointment a ON a.id=r.source_appointment_id
 JOIN appointment b ON b.id=r.new_appointment_id
 JOIN clinic_slot s ON s.id=a.slot_id JOIN clinic_slot t ON t.id=b.slot_id
 LEFT JOIN visit_queue q ON q.appointment_id=a.id
 WHERE r.outcome='SUCCEEDED' AND (a.owner_user_id<>r.owner_user_id OR b.owner_user_id<>r.owner_user_id
    OR a.patient_id<>b.patient_id OR s.doctor_id<>t.doctor_id OR a.slot_id=b.slot_id
    OR b.slot_id<>r.target_slot_id OR a.status<>'CANCELLED' OR NOT(a.cancelled_by<=>'PATIENT')
    OR a.cancel_reason IS NOT NULL OR NOT(a.cancelled_at<=>r.decided_at)
    OR a.attendance IS NOT NULL OR q.id IS NOT NULL OR b.request_id<>CONCAT('r-',REPLACE(r.request_id,'-','')));

SELECT COUNT(*) FROM appointment_reschedule r JOIN appointment a
 ON a.owner_user_id=r.owner_user_id AND a.request_id=CONCAT('r-',REPLACE(r.request_id,'-',''))
 WHERE r.outcome='REJECTED';

SELECT COUNT(*) FROM appointment a LEFT JOIN appointment_reschedule r ON r.new_appointment_id=a.id
 WHERE a.request_id LIKE 'r-%' AND r.id IS NULL;

SELECT COUNT(*) FROM waitlist_entry w JOIN appointment a ON a.id=w.appointment_id
 LEFT JOIN notification_event e ON e.appointment_id=a.id AND e.event='WAITLIST_OFFER'
 LEFT JOIN notification n ON n.event_id=e.id
 WHERE e.id IS NULL OR e.recipient_id<>a.owner_user_id OR w.patient_id<>a.patient_id
    OR w.owner_user_id<>a.owner_user_id OR a.slot_id<>w.slot_id
    OR (e.status='SENT')<>(n.event_id IS NOT NULL);

SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema=DATABASE();

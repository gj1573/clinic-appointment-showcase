-- 仅在本轮整库独占的夹具上执行。结果中任何非零值均阻断交付。
SELECT COUNT(*) FROM clinic_slot s WHERE remaining NOT BETWEEN 0 AND capacity
 OR capacity-remaining<>(SELECT COUNT(*) FROM appointment a WHERE a.slot_id=s.id AND a.status IN ('PENDING','BOOKED','SEEN'));
SELECT COUNT(*) FROM (SELECT slot_id,patient_id FROM appointment WHERE status IN ('PENDING','BOOKED','SEEN')
 GROUP BY slot_id,patient_id HAVING COUNT(*)>1) duplicates;
SELECT COUNT(*) FROM appointment WHERE NOT (active_patient_id <=> IF(status IN ('PENDING','BOOKED','SEEN'),patient_id,NULL));
SELECT COUNT(*) FROM (SELECT slot_id FROM visit_queue WHERE status IN ('CALLED','IN_SERVICE')
 GROUP BY slot_id HAVING COUNT(*)>1) multiple_current;
SELECT COUNT(*) FROM appointment a LEFT JOIN notification_event e ON e.appointment_id=a.id AND e.event='SLOT_SUSPENDED'
 LEFT JOIN notification n ON n.event_id=e.id
 WHERE (a.cancelled_by='ADMIN' AND (e.id IS NULL OR n.event_id IS NULL OR e.recipient_id<>a.owner_user_id OR e.slot_id<>a.slot_id))
 OR (e.id IS NOT NULL AND NOT (a.cancelled_by <=> 'ADMIN'))
 OR (a.status='EXPIRED' AND a.attendance IS NOT NULL);
SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema=DATABASE();

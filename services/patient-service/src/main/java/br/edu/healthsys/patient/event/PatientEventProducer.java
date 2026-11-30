package br.edu.healthsys.patient.event;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

@Component
public class PatientEventProducer {

    private static final Logger log = LoggerFactory.getLogger(PatientEventProducer.class);
    public static final String PATIENT_CREATED_TOPIC = "pacientes.cadastrado";

    private final KafkaTemplate<String, Object> kafkaTemplate;

    public PatientEventProducer(KafkaTemplate<String, Object> kafkaTemplate) {
        this.kafkaTemplate = kafkaTemplate;
    }

    public void publishPatientCreated(PatientCreatedPayload payload) {
        EventEnvelope<PatientCreatedPayload> envelope = EventEnvelope.of(PATIENT_CREATED_TOPIC, null, payload);

        String messageKey = payload.idPaciente() != null ? payload.idPaciente().toString() : envelope.eventId();
        log.info("Publicando evento {} no topico {} com key={} e eventId={}",
                PATIENT_CREATED_TOPIC, PATIENT_CREATED_TOPIC, messageKey, envelope.eventId());
        kafkaTemplate.send(PATIENT_CREATED_TOPIC, messageKey, envelope);
    }
}

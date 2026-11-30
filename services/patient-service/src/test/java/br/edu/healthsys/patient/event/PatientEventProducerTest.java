package br.edu.healthsys.patient.event;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;

import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Captor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.kafka.core.KafkaTemplate;

@ExtendWith(MockitoExtension.class)
class PatientEventProducerTest {

    @Mock
    private KafkaTemplate<String, Object> kafkaTemplate;

    @Captor
    private ArgumentCaptor<EventEnvelope<PatientCreatedPayload>> envelopeCaptor;

    @Test
    void deveria_publicar_evento_pacientes_cadastrado_com_id_do_paciente_como_chave() {
        PatientEventProducer producer = new PatientEventProducer(kafkaTemplate);
        UUID patientId = UUID.randomUUID();
        PatientCreatedPayload payload = new PatientCreatedPayload(patientId, "Joao da Silva", LocalDate.of(1990, 1, 1));

        producer.publishPatientCreated(payload);

        verify(kafkaTemplate).send(eq("pacientes.cadastrado"), eq(patientId.toString()), envelopeCaptor.capture());
        EventEnvelope<PatientCreatedPayload> envelope = envelopeCaptor.getValue();
        assertEquals("pacientes.cadastrado", envelope.eventType());
        assertEquals(payload, envelope.payload());
    }
}

package br.edu.healthsys.patient.event;

import java.time.LocalDate;
import java.util.UUID;

public record PatientCreatedPayload(
        UUID idPaciente,
        String nome,
        LocalDate dataNascimento
) {}

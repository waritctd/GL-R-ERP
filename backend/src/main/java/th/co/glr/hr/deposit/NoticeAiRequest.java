package th.co.glr.hr.deposit;

import java.time.LocalDate;

/** Body of PUT /deposit-notices/{id}/ai and /remaining-invoices/{id}/ai. A blank {@code aiNumber} clears all three fields. */
public record NoticeAiRequest(String aiNumber, LocalDate aiDate, Long attachmentId) {}

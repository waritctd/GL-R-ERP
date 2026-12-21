package th.co.glr.hr.ticket;

import jakarta.validation.constraints.NotBlank;

/** {@code toImport} (boxed: Jackson 3 rejects an omitted primitive) rings the import bell: a sales rep's message to import. */
public record CommentRequest(@NotBlank String message, Boolean toImport) {
    public CommentRequest(String message) { this(message, null); }
}

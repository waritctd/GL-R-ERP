package th.co.glr.hr.deliveryrequest;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.DeliveryContact;

/** The round's {@code delivery_contacts} JSONB (V266) to and from the record (feedback #119). */
public final class DeliveryContactsJson {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final TypeReference<List<DeliveryContact>> LIST = new TypeReference<>() {};

    private DeliveryContactsJson() {}

    /** Null or empty text reads as no contacts. */
    public static List<DeliveryContact> read(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            return List.copyOf(JSON.readValue(json, LIST));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("delivery_contacts is not a contact list", e);
        }
    }

    /** No contacts are stored as SQL NULL. */
    public static String write(List<DeliveryContact> contacts) {
        if (contacts == null || contacts.isEmpty()) {
            return null;
        }
        try {
            return JSON.writeValueAsString(contacts);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}

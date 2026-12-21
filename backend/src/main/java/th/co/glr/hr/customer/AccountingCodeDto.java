package th.co.glr.hr.customer;

/** One accounting customer code (รหัสลูกค้า) and the name accounting files it under. */
public record AccountingCodeDto(String code, String name, String taxId) {}

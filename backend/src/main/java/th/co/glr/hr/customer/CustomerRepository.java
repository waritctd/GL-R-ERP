package th.co.glr.hr.customer;

import java.util.List;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.location.ThaiLocationRepository;
import th.co.glr.hr.location.ThaiAddress;
import java.util.Map;
import java.util.Optional;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;

@Repository
public class CustomerRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public CustomerRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<CustomerDto> findById(long id) {
        try {
            CustomerDto customer = jdbc.queryForObject(
                """
                SELECT customer_id, name, tax_id, address, branch, phone, address_line, province_code, district_code, subdistrict_code, postal_code, province_name_th, district_name_th, subdistrict_name_th, legacy_address, customer_code
                  FROM customers.customer
                 WHERE customer_id = :id
                """,
                Map.of("id", id),
                (rs, i) -> new CustomerDto(
                    rs.getLong("customer_id"),
                    rs.getString("name"),
                    rs.getString("tax_id"),
                    rs.getString("address"),
                    rs.getString("branch"),
                    rs.getString("phone"), rs.getString("address_line"), rs.getString("province_code"),
                rs.getString("district_code"), rs.getString("subdistrict_code"), rs.getString("postal_code"),
                rs.getString("province_name_th"), rs.getString("district_name_th"), rs.getString("subdistrict_name_th"), rs.getString("legacy_address"), rs.getString("customer_code")
                )
            );
            return Optional.ofNullable(customer);
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }


    public List<CustomerDto> search(String q) {
        // % _ and \ typed by the user are literal. A customer code matches whole, or from its start once three
        // characters are typed, and an exact code comes first: the customer a code names is always inside the 30 rows
        // and a one-letter search is not flooded by every code that starts with that letter.
        String text = q == null ? "" : q.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
        String pattern = "%" + text + "%";
        return jdbc.query(
            """
            SELECT customer_id, name, tax_id, address, branch, phone, address_line, province_code, district_code, subdistrict_code, postal_code, province_name_th, district_name_th, subdistrict_name_th, legacy_address, customer_code
              FROM customers.customer
             WHERE name ILIKE :q OR tax_id ILIKE :q OR customer_code ILIKE :codePrefix
             ORDER BY (customer_code IS NOT NULL AND upper(customer_code) = upper(:code)) DESC, name
             LIMIT 30
            """,
            Map.of("q", pattern, "codePrefix", text.isEmpty() ? "%" : text.length() >= 3 ? text + "%" : text, "code", q == null ? "" : q.trim()),
            (rs, i) -> new CustomerDto(
                rs.getLong("customer_id"),
                rs.getString("name"),
                rs.getString("tax_id"),
                rs.getString("address"),
                rs.getString("branch"),
                rs.getString("phone"), rs.getString("address_line"), rs.getString("province_code"),
                rs.getString("district_code"), rs.getString("subdistrict_code"), rs.getString("postal_code"),
                rs.getString("province_name_th"), rs.getString("district_name_th"), rs.getString("subdistrict_name_th"), rs.getString("legacy_address"), rs.getString("customer_code")
            )
        );
    }

    public CustomerDto create(String name, String taxId, String address, String branch, String phone) {
        GeneratedKeyHolder keyHolder = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO customers.customer (name, tax_id, address, branch, phone)
            VALUES (:name, :taxId, :address, :branch, :phone)
            """,
            new MapSqlParameterSource()
                .addValue("name", name)
                .addValue("taxId", taxId)
                .addValue("address", address)
                .addValue("branch", branch)
                .addValue("phone", phone),
            keyHolder, new String[]{"customer_id"});
        long id = keyHolder.getKey().longValue();
        return new CustomerDto(id, name, taxId, address, branch, phone);
    }

    /** PATCH-shaped update (owner feedback F7, 2026-09-10): only the fields the caller actually sent are written —
     * a null argument means "leave this column alone", which is what COALESCE(:x, column) expresses in one
     * statement without a read-modify-write race. */
    public Optional<CustomerDto> update(long id, String name, String taxId, String address,
                                        String branch, String phone) {
        int updated = jdbc.update("""
            UPDATE customers.customer
               SET name    = COALESCE(:name, name),
                   tax_id  = COALESCE(:taxId, tax_id),
                   legacy_address = CASE WHEN CAST(:address AS text) IS NOT NULL THEN COALESCE(legacy_address, address) ELSE legacy_address END,
                   address = COALESCE(:address, address),
                   address_line = CASE WHEN CAST(:address AS text) IS NOT NULL THEN NULL ELSE address_line END,
                   province_code = CASE WHEN CAST(:address AS text) IS NOT NULL THEN NULL ELSE province_code END,
                   district_code = CASE WHEN CAST(:address AS text) IS NOT NULL THEN NULL ELSE district_code END,
                   subdistrict_code = CASE WHEN CAST(:address AS text) IS NOT NULL THEN NULL ELSE subdistrict_code END,
                   postal_code = CASE WHEN CAST(:address AS text) IS NOT NULL THEN NULL ELSE postal_code END,
                   province_name_th = CASE WHEN CAST(:address AS text) IS NOT NULL THEN NULL ELSE province_name_th END,
                   district_name_th = CASE WHEN CAST(:address AS text) IS NOT NULL THEN NULL ELSE district_name_th END,
                   subdistrict_name_th = CASE WHEN CAST(:address AS text) IS NOT NULL THEN NULL ELSE subdistrict_name_th END,
                   branch  = COALESCE(:branch, branch),
                   phone   = COALESCE(:phone, phone)
             WHERE customer_id = :id
            """,
            new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("name", name)
                .addValue("taxId", taxId)
                .addValue("address", address)
                .addValue("branch", branch)
                .addValue("phone", phone));
        return updated == 0 ? Optional.empty() : findById(id);
    }

    /** Spec 0038: the address a slip sender typed, saved only when the record has none. An address already there stays. */
    public void fillAddress(long id, String address, String branch) {
        jdbc.update("""
            UPDATE customers.customer SET address = :address, branch = :branch
             WHERE customer_id = :id AND COALESCE(btrim(address), '') = ''
            """, new MapSqlParameterSource().addValue("id", id).addValue("address", address).addValue("branch", branch));
    }

    /** Every accounting customer code, for the รหัสลูกค้า picker. */
    public List<AccountingCodeDto> accountingCodes() {
        return jdbc.query("SELECT code, name, tax_id FROM customers.accounting_code ORDER BY code",
            (rs, i) -> new AccountingCodeDto(rs.getString("code"), rs.getString("name"), rs.getString("tax_id")));
    }

    /** Sets the customer's รหัสลูกค้า, or clears it when {@code code} is null. False when the code is not in the list. */
    public boolean setCustomerCode(long id, String code) {
        return jdbc.update("""
            UPDATE customers.customer SET customer_code = CAST(:code AS varchar)
             WHERE customer_id = :id
               AND (CAST(:code AS varchar) IS NULL OR EXISTS (SELECT 1 FROM customers.accounting_code a WHERE a.code = :code))
            """, new MapSqlParameterSource("id", id).addValue("code", code)) > 0;
    }

    /**
     * The branches a document of this customer offers besides สำนักงานใหญ่ (request #153): the customer's own branch, then
     * the ones reps added, oldest first.
     */
    public List<String> branchNames(long customerId) {
        return jdbc.queryForList("""
            SELECT name FROM (
                SELECT btrim(c.branch) AS name, 0 AS rank, 0 AS id FROM customers.customer c WHERE c.customer_id = :id
                UNION ALL
                SELECT b.name, 1, b.customer_branch_id FROM customers.customer_branch b WHERE b.customer_id = :id
            ) x
             WHERE name IS NOT NULL AND name <> '' AND name <> :headOffice
             GROUP BY name ORDER BY MIN(rank), MIN(id)
            """, new MapSqlParameterSource("id", customerId).addValue("headOffice", CustomerPrintRule.HEAD_OFFICE), String.class);
    }

    /** Saves a branch on the customer. A name it already has is left alone. */
    public void addBranch(long customerId, String name, long actorId, String actorName) {
        jdbc.update("""
            INSERT INTO customers.customer_branch (customer_id, name, created_by_id, created_by_name)
            VALUES (:id, :name, :actorId, :actorName)
            ON CONFLICT (customer_id, name) DO NOTHING
            """, new MapSqlParameterSource("id", customerId).addValue("name", name)
                .addValue("actorId", actorId).addValue("actorName", actorName));
    }

    @Transactional
    public CustomerDto createStructured(String name, String taxId, String branch, String phone,
        String line, String province, String district, String subdistrict, String postal) {
        ThaiAddress address = new ThaiLocationRepository(jdbc).resolve(line, province, district, subdistrict, postal);
        CustomerDto customer = create(name, taxId, null, branch, phone);
        writeStructured(customer.id(), address);
        return findById(customer.id()).orElseThrow();
    }

    @Transactional
    public Optional<CustomerDto> updateStructured(long id, String name, String taxId, String branch, String phone,
        String line, String province, String district, String subdistrict, String postal) {
        ThaiAddress address = new ThaiLocationRepository(jdbc).resolve(line, province, district, subdistrict, postal);
        if (update(id, name, taxId, null, branch, phone).isEmpty()) return Optional.empty();
        writeStructured(id, address);
        return findById(id);
    }

    private void writeStructured(long id, ThaiAddress a) {
        jdbc.update("""
            UPDATE customers.customer SET
                legacy_address=CASE WHEN province_code IS NULL THEN COALESCE(legacy_address,address) ELSE legacy_address END,
                address=:address, address_line=:line, province_code=:province, district_code=:district,
                subdistrict_code=:subdistrict, postal_code=:postal,
                province_name_th=:pn, district_name_th=:dn, subdistrict_name_th=:sn
            WHERE customer_id=:id
            """, new MapSqlParameterSource("id", id).addValue("address", a.printable())
                .addValue("line",a.addressLine()).addValue("province",a.provinceCode())
                .addValue("district",a.districtCode()).addValue("subdistrict",a.subdistrictCode())
                .addValue("postal",a.postalCode()).addValue("pn",a.provinceNameTh())
                .addValue("dn",a.districtNameTh()).addValue("sn",a.subdistrictNameTh()));
    }
}

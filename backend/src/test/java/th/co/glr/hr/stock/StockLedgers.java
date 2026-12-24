package th.co.glr.hr.stock;

import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

/** Hands the real ledger to integration tests of the features that move stock (its repository is private to this package). */
public final class StockLedgers {
    private StockLedgers() {}

    public static StockLedger real(NamedParameterJdbcTemplate jdbc) {
        return new StockLedger(new StockLedgerRepository(jdbc));
    }
}

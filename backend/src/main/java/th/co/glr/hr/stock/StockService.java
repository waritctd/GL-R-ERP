package th.co.glr.hr.stock;

import java.util.Locale;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.auth.StockAccess;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.Page;
import th.co.glr.hr.common.PageRequest;
import th.co.glr.hr.stock.StockDtos.ModelDetail;
import th.co.glr.hr.stock.StockDtos.ModelRow;
import th.co.glr.hr.stock.StockDtos.MovementRow;

/** Reading stock (spec 0031). Moving it is {@link StockLedger}. */
@Service
public class StockService {
    static final int PAGE_SIZE = 50;

    private final StockRepository repo;

    public StockService(StockRepository repo) {
        this.repo = repo;
    }

    @Transactional(readOnly = true)
    public Page<ModelRow> models(String q, Integer page, Integer size, UserPrincipal actor) {
        StockAccess.requireRead(actor);
        PageRequest p = page(page, size);
        String term = q == null ? "" : q.trim().toLowerCase(Locale.ROOT);
        return new Page<>(repo.listModels(term, p), p.page(), p.size(), repo.countModels(term));
    }

    @Transactional(readOnly = true)
    public ModelDetail model(long id, UserPrincipal actor) {
        StockAccess.requireRead(actor);
        var m = repo.findModel(id).orElseThrow(StockService::notFound);
        return new ModelDetail(m.model(), m.pcsPerSqm(), m.pcsPerBox(), repo.places(id));
    }

    @Transactional(readOnly = true)
    public Page<MovementRow> movements(long id, Integer page, Integer size, UserPrincipal actor) {
        StockAccess.requireRead(actor);
        if (!repo.modelExists(id)) {
            throw notFound();
        }
        PageRequest p = page(page, size);
        return new Page<>(repo.movements(id, p), p.page(), p.size(), repo.countMovements(id));
    }

    private static PageRequest page(Integer page, Integer size) {
        PageRequest p = PageRequest.resolve(page, size == null || size <= 0 ? PAGE_SIZE : size);
        return new PageRequest(p.page(), Math.min(p.size(), PAGE_SIZE));
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรุ่นสินค้าในสต็อก");
    }
}

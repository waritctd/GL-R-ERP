package th.co.glr.hr.importtreasury;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;

/** The page parse on a made up board; never touches a real site. */
class UobFxReaderTest {
    @Test
    void parse_takesBuyTtAndSellTtOfUsdAndEur_dateFromScript_missingCurrencyFails() throws Exception {
        String html = Files.readString(Path.of("src/test/resources/fixtures/uob-fx-board.html"));
        var quotes = UobFxReader.parse(html);
        assertThat(quotes).hasSize(2);
        assertThat(quotes.get(0).currency()).isEqualTo("USD");
        assertThat(quotes.get(0).buyingTt()).isEqualByComparingTo("32.3050");
        assertThat(quotes.get(0).sellingTt()).isEqualByComparingTo("32.6000");
        assertThat(quotes.get(1).sellingTt()).isEqualByComparingTo("38.2");
        assertThat(quotes.get(1).rateDate()).isEqualTo(LocalDate.of(2026, 12, 9));
        assertThatThrownBy(() -> UobFxReader.parse(html.replace("EUR", "GBP"))).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> UobFxReader.parse(html.replace("rateDateIso", "x"))).isInstanceOf(IllegalStateException.class);
    }
}

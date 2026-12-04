package io.typeforge.artifacts;

import io.typeforge.shared.DomainException;
import java.io.ByteArrayOutputStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class MaterialPdfTest {
    @Test void extractsActualTextAndRejectsImageOnlyOrOversizedPageSets() throws Exception {
        try(var document=new PDDocument();var bytes=new ByteArrayOutputStream()) {
            var page=new PDPage();document.addPage(page);
            try(var stream=new PDPageContentStream(document,page)) {
                stream.beginText();stream.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA),12);
                stream.newLineAtOffset(20,700);stream.showText("Java generic invariance: List<Integer> is not List<Number>.");stream.endText();
            }
            document.save(bytes);
            var parsed=MaterialService.extract("lesson.pdf",bytes.toByteArray());
            assertTrue(parsed.text().contains("List<Integer>"));assertEquals("application/pdf",parsed.mediaType());
        }
        try(var document=new PDDocument();var bytes=new ByteArrayOutputStream()) {
            document.addPage(new PDPage());document.save(bytes);
            assertThrows(DomainException.class,()->MaterialService.extract("scan.pdf",bytes.toByteArray()));
            for(int n=0;n<80;n++) document.addPage(new PDPage());bytes.reset();document.save(bytes);
            assertThrows(DomainException.class,()->MaterialService.extract("many-pages.pdf",bytes.toByteArray()));
        }
    }
}

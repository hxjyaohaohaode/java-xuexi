package io.typeforge.artifacts;

import com.fasterxml.jackson.databind.JsonNode;
import io.typeforge.identity.IdentityService;
import io.typeforge.ingestion.BoundedDocumentText;
import io.typeforge.shared.DomainException;
import java.io.IOException;
import java.security.Principal;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1")
public class MaterialController {
    private final MaterialService materials;
    private final IdentityService users;
    public MaterialController(MaterialService materials,IdentityService users) {this.materials=materials;this.users=users;}
    private UUID owner(Principal principal) {return users.session(principal.getName()).userId();}
    @GetMapping("/workspaces/{id}/materials")
    public MaterialService.Page list(Principal principal,@PathVariable UUID id,@RequestParam(required=false) UUID cursor,@RequestParam(defaultValue="100") int limit,
        @RequestParam(required=false) String q,@RequestParam(required=false) String folder) {return materials.list(owner(principal),id,cursor,limit,q,folder);}
    @PostMapping(value="/workspaces/{id}/materials",consumes=MediaType.MULTIPART_FORM_DATA_VALUE) @ResponseStatus(HttpStatus.CREATED)
    public MaterialService.Material upload(Principal principal,@PathVariable UUID id,@RequestPart("file") MultipartFile file,
        @RequestParam(defaultValue="") String folder,@RequestHeader("Idempotency-Key") String key) {
        if(file.getSize()>BoundedDocumentText.MAX_FILE_BYTES) throw new DomainException("DOCUMENT_TOO_LARGE",413,"Documents are limited to 1 MiB");
        try(var stream=file.getInputStream()) {return materials.upload(owner(principal),id,file.getOriginalFilename(),stream.readNBytes(BoundedDocumentText.MAX_FILE_BYTES+1),folder,key);}
        catch(IOException failure) {throw DomainException.invalid("Document upload is incomplete; retry the selected file");}
    }
    @PostMapping("/workspaces/{id}/material-folders") @ResponseStatus(HttpStatus.CREATED)
    public Map<String,String> folder(Principal principal,@PathVariable UUID id,@RequestBody JsonNode input,@RequestHeader("Idempotency-Key") String key) {
        if(!input.isObject() || input.size()!=1 || !input.path("name").isTextual()) throw DomainException.invalid("A folder needs its name");
        return materials.createFolder(owner(principal),id,input.get("name").asText(),key);
    }
    @PatchMapping("/materials/{id}")
    public MaterialService.Material move(Principal principal,@PathVariable UUID id,@RequestBody JsonNode input) {
        if(!input.isObject() || input.size()!=2 || !input.path("folder").isTextual() || !input.path("expectedRevision").isInt()) throw DomainException.invalid("A move needs folder and expectedRevision");
        return materials.move(owner(principal),id,input.get("folder").asText(),input.get("expectedRevision").asInt());
    }
}

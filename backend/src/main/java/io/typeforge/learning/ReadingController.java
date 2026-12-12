package io.typeforge.learning;

import com.fasterxml.jackson.databind.JsonNode;
import io.typeforge.identity.IdentityService;
import java.security.Principal;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class ReadingController {
    private final ReadingService readings;
    private final IdentityService users;
    private final PersonalLearningPath path;
    private final LearningRoute route;
    public ReadingController(ReadingService readings,IdentityService users,PersonalLearningPath path, LearningRoute route) {
        this.readings=readings; this.users=users; this.path=path; this.route=route;
    }
    @PutMapping("/workspaces/{id}/learning-path")
    public LearningRoute.Settings savePath(Principal principal, @PathVariable UUID id, @RequestBody JsonNode input) {
        return route.save(users.session(principal.getName()).userId(), id, input);
    }
    @GetMapping("/workspaces/{id}/learning-path")
    public PersonalLearningPath.Path path(Principal principal,@PathVariable UUID id) {return path.get(users.session(principal.getName()).userId(),id);}
    @PostMapping("/learning-events") @ResponseStatus(HttpStatus.CREATED)
    public ReadingService.Receipt record(Principal principal,@RequestBody JsonNode input,@RequestHeader("Idempotency-Key") String key) {return readings.record(users.session(principal.getName()).userId(),input,key);}
    @GetMapping("/workspaces/{id}/readings")
    public Map<String,Object> history(Principal principal,@PathVariable UUID id) {return Map.of("items",readings.history(users.session(principal.getName()).userId(),id));}
}

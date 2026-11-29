package plugins

import "testing"

func TestLocalWorkspaceKeepsNativeComfyUIEnabled(t *testing.T) {
	local := NewLocalWorkspace(nil, nil)
	statuses, err := local.WorkflowStatusesForUser("local-user")
	if err != nil {
		t.Fatal(err)
	}
	if statuses[WorkflowComfyUILocal] != StatusEnabled || statuses[WorkflowRunningHub] != StatusDisabled {
		t.Fatalf("unexpected local workflow statuses: %v", statuses)
	}
	if err := local.RequireWorkflowForUser("local-user", "comfyui-local-image"); err != nil {
		t.Fatal(err)
	}
	standard, err := New(nil, nil).WorkflowStatusesForUser("local-user")
	if err != nil {
		t.Fatal(err)
	}
	if standard[WorkflowComfyUILocal] != StatusDisabled {
		t.Fatalf("non-local workflow activation changed: %v", standard)
	}
}

import os
def audit_visual_proofs(assets_dir="toolkit/assets"):
    files = ["baseline_telemetry.png", "mediator_active_teal.png", "turbo_crimson_profile.png"]
    for f in files:
        p = os.path.join(assets_dir, f)
        print(f"✔ Verified {p} ({os.path.getsize(p)/1024:.1f} KB)" if os.path.exists(p) else f"❌ Missing {p}")
if __name__ == "__main__":
    audit_visual_proofs()

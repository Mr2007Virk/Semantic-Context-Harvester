import os, argparse
def generate_tree(dir_path, prefix=""):
    if not os.path.exists(dir_path): return ""
    items = [x for x in sorted(os.listdir(dir_path)) if not x.startswith('.') and x != '__pycache__']
    out = []
    for i, item in enumerate(items):
        is_last = (i == len(items) - 1)
        out.append(f"{prefix}{'└── ' if is_last else '├── '}{item}")
        p = os.path.join(dir_path, item)
        if os.path.isdir(p):
            sub = generate_tree(p, prefix + ("    " if is_last else "│   "))
            if sub: out.append(sub)
    return "\n".join(out)
if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=".")
    print(generate_tree(ap.parse_args().dir))

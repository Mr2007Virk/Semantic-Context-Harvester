import os
def initialize_empty_workspace():
    for d in ["extension", "toolkit/assets", "toolkit/scripts", "toolkit/tests"]:
        os.makedirs(d, exist_ok=True)
    print("✔ Two-folder architecture (/extension & /toolkit) initialized.")
if __name__ == "__main__":
    initialize_empty_workspace()

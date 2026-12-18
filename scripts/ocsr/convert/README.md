# MolScribe float16 checkpoint converter

`convert_molscribe_fp16.py` turns MolScribe's checkpoint into a smaller one.

## What the file is

`swin_base_char_aux_1m.pth` is MolScribe's original float32 model
(Hugging Face `yujieq/MolScribe`, revision `a0189776b7415b82795c7ee81eed311bf5c8724b`,
1,134,940,406 bytes, SHA-256 `6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d`).
In `apps/desktop/src-tauri/src/ocsr_engine/pins.rs` it is `LEGACY_FP32_MODEL`: engines installed
before the float16 model still hold it and keep working, but nothing downloads it any more. New
installs download this converter's output instead, `swin_base_char_aux_1m.fp16.pth`, pinned there as
`MODEL` (194,273,060 bytes).
The original holds three things the app uses (`args`, `encoder`, `decoder`) and training state it
never uses (the optimizer and so on).

## Why float16

- The download drops from about 1,135 MB to about 194 MB (194,273,060 bytes).
- The training state is dropped.
- MolScribe loads the weights with `load_state_dict`, which copies them into its float32
  parameters. The model still runs in float32; its weights are just rounded to float16 first.

The converter keeps only `args`, `encoder` and `decoder`, and changes only float32 tensors
(integer buffers stay as they are). It refuses to write anything if a value is too large for
float16 (above 65504) or is inf/NaN. It counts values that were not zero and became zero, and
prints them.

## Reproduce

Use the engine's own Python, from an installed engine (torch 2.14.0, as pinned), or any
Python 3.10+ with torch:

```
python -I convert_molscribe_fp16.py convert --input swin_base_char_aux_1m.pth --output swin_base_char_aux_1m.fp16.pth
python -I convert_molscribe_fp16.py verify  --input swin_base_char_aux_1m.pth --candidate swin_base_char_aux_1m.fp16.pth
python -I convert_molscribe_fp16.py self-test
```

`convert` and `verify` accept only the pinned input (size and SHA-256 are checked first).
`convert` refuses an output that is the input file under another name (the same path, a case
variant on a case-insensitive file system such as the macOS and Windows defaults, a symbolic link
or a hard link), so it can never write over its source.
`self-test` needs no download.

## Check with `verify`, not with the hash

`torch.save` can lay out the same tensors as different bytes in different torch versions, so
the output's SHA-256 may not match another run. `verify` is the reproducibility check: it loads
the candidate with `weights_only=True` and checks that the keys, their order, the shapes and
the dtypes match, and that every float16 value is bit-identical to the source's
`.to(torch.float16)`. It prints `PASS` (exit 0) or `FAIL` with the first differences (exit 1).

## License

The MolScribe weights are MIT licensed, Copyright (c) 2022 Yujie Qian. The MIT license text must
travel with any published copy, including this float16 one.

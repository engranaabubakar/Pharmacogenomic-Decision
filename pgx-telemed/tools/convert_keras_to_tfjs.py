"""
Convert a Keras .keras model to TensorFlow.js format.

Usage:
  python tools/convert_keras_to_tfjs.py models/best_cnn_lstm_model.keras frontend/models/vitals_model

Requires:
  - Python 3.10+
  - keras>=3
  - tensorflow>=2.13
  - tensorflowjs>=4
"""
import argparse
import os
import subprocess
import sys

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('keras_path', help='.keras model file')
    ap.add_argument('out_dir', help='Output dir for TF.js model.json + shards')
    args = ap.parse_args()

    try:
        import keras
    except Exception as e:
        print('ERROR: keras not available. Install keras>=3.', file=sys.stderr)
        sys.exit(1)

    try:
        m = keras.saving.load_model(args.keras_path, compile=False)
    except Exception as e:
        print(f'ERROR: failed to load {args.keras_path}: {e}', file=sys.stderr)
        sys.exit(2)

    # Export SavedModel (Keras 3)
    saved_dir = os.path.join(os.path.dirname(args.keras_path), 'export_savedmodel')
    try:
        m.export(saved_dir)
    except AttributeError:
        # Fallback: Keras <3
        import tensorflow as tf
        tf.saved_model.save(m, saved_dir)

    # Convert to TF.js
    cmd = [sys.executable, '-m', 'tensorflowjs_converter', '--input_format', 'tf_saved_model', '--saved_model_tags', 'serve', saved_dir, args.out_dir]
    print('Running:', ' '.join(cmd))
    subprocess.check_call(cmd)
    print('TF.js model saved to', args.out_dir)

if __name__ == '__main__':
    main()


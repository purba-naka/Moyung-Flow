"""The agent passes num_retries to litellm, whose retry path imports tenacity. The fake completions
used elsewhere never reach that path, so this test goes through the real litellm.completion."""

import importlib

import litellm
import pytest


def test_tenacity_is_installed():
    importlib.import_module("tenacity")


def test_real_litellm_retry_path_surfaces_the_provider_error():
    err = litellm.RateLimitError("terlalu cepat", "openai", "x")
    with pytest.raises(litellm.RateLimitError) as e:
        litellm.completion(
            model="openai/x",
            messages=[{"role": "user", "content": "hi"}],
            mock_response=err,
            num_retries=2,
            timeout=5,
        )
    assert "tenacity" not in str(e.value)

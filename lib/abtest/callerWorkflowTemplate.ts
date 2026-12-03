export const CALLER_WORKFLOW_PATH = '.github/workflows/driftseek-ab.yml';

export const CALLER_WORKFLOW_YAML = `name: DriftSeek A/B Runner

on:
  workflow_dispatch:
    inputs:
      run_id:
        description: 'DriftSeek run correlation UUID'
        required: false
        default: ''
      target_repo:
        description: 'Target repository (defaults to current repository)'
        required: false
        default: ''
      baseline_branch:
        description: 'Baseline branch (Branch A)'
        required: true
        default: 'main'
      candidate_branch:
        description: 'Candidate branch (Branch B)'
        required: true
      seek_api_url:
        description: 'DriftSeek callback base URL'
        required: true
      gate_mode:
        description: 'Evaluation mode (regression-guard or strict-speedup)'
        required: false
        default: 'regression-guard'
      platform:
        description: 'Target platform (auto, web-backend, web-frontend, mobile, desktop, library)'
        required: false
        default: 'auto'
      test_path:
        description: 'Optional endpoint path override'
        required: false
        default: 'auto'
      app_port:
        description: 'Optional application port override'
        required: false
        default: ''
      start_command:
        description: 'Optional start command override'
        required: false
        default: ''
      build_command:
        description: 'Optional build command override'
        required: false
        default: ''

permissions: {}

jobs:
  driftseek-ab:
    uses: ojaswi1234/drift_seek/.github/workflows/ab-reusable.yml@main
    permissions:
      contents: read
      id-token: write
    with:
      run_id: \${{ inputs.run_id }}
      target_repo: \${{ inputs.target_repo != '' && inputs.target_repo || github.repository }}
      baseline_branch: \${{ inputs.baseline_branch }}
      candidate_branch: \${{ inputs.candidate_branch }}
      seek_api_url: \${{ inputs.seek_api_url }}
      gate_mode: \${{ inputs.gate_mode }}
      platform: \${{ inputs.platform }}
      test_path: \${{ inputs.test_path }}
      app_port: \${{ inputs.app_port }}
      start_command: \${{ inputs.start_command }}
      build_command: \${{ inputs.build_command }}
`;

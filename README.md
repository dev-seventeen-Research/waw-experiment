# waw-experiment
An experimental PoC for an Event-Driven Ontological Computation VM.

This project is inspired by two research papers, which are listed in the `References` section at the end of this document.

This VM is tentatively named **wāw** (the Phoenician letter wāw, which corresponds to the letter υ in Greek, the first letter of υπαρξη).

## Overview
This project provides an experimental PoC for event-driven ontology computation, integrating the ontological description methods from **"The Event-Mediated Ontological Description of the World"** with the computation framework of **"Event-Driven Ontological Computation"**.

For detailed requirements, design principles, and the processing contract, please refer to the specification:
[spec-waw-experiment.md](./spec-waw-experiment.md)

## Quick Start
This project is set up with Docker and TypeScript. Follow these steps to get started.

### 1. Prerequisites
- Docker and Docker Compose installed on your machine.

### 2. Setup
Clone the repository and install dependencies (optional, as Docker handles this):
```bash
npm install
```

### 3. Build and Run
Build the Docker image and start the application:
```bash
docker-compose build
docker-compose up
```
The application will start and output a "Hello from TypeScript!" message.

### 4. Run Integration Test
Run the integration acceptance tests:
```bash
npm test
```
The test runner writes one JSON evidence file per acceptance criterion (AC-01 through AC-13) to `test-results/acceptance-evidence/`. Each file contains the input fixture, execution conditions, observed output, assertions, pass/fail status, and separate run metadata. AC-02 and AC-03 include multiple input cases in their respective files. Evidence is overwritten on the next test run.

**Note on** `index.ts`:  
The current implementation focuses on the core logic of the Ontological VM and Mapping Gate. While `index.ts` is defined in the requirements as an entry point, it is currently out of scope for this experimental PoC. For verification of the VM's behavior, please run the integration tests provided in `test_integration.ts`.

## Project Structure
- `src/`: Source code (Models, Types, Utils)
- `data/`: Sample data (Initial state, Rules)
- `spec-waw-experiment.md`: Requirements and specifications

## References
- [The Event-Mediated Ontological Description of the World](https://the-event-mediated-ontological-description-of-the-world.dev-seventeen.workers.dev/)
- [Event-Driven Ontological Computation](https://event-driven-ontological-computation.dev-seventeen.workers.dev/)

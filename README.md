# waw-experiment
An experimental PoC for an Event-Driven Ontological Computation VM.

This VM is tentatively named **waw** (the Phoenician letter waw, which corresponds to the letter υ in Greek, the first letter of υπαρξη).

## Overview
This project provides an experimental PoC for event-driven ontology computation. It provides a reference implementation where a limited world (described in RDF/OWL 2) is subjected to events, and transitions are executed and verified.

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
To run the pre-configured integration test using the sample data:
```bash
docker-compose run app npx ts-node src/test_integration.ts
```
**Note on** `index.ts`:  
The current implementation focuses on the core logic of the Ontological VM and Mapping Gate. While `index.ts` is defined in the requirements as an entry point, it is currently out of scope for this experimental PoC. For verification of the VM's behavior, please run the integration tests provided in `test_integration.ts`.

## Project Structure
- `src/`: Source code (Models, Types, Utils)
- `data/`: Sample data (Initial state, Rules)
- `spec-waw-experiment.md`: Requirements and specifications

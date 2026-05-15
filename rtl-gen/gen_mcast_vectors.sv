`timescale 1ns / 1ps

// Golden vector generator for multicast routing
// Tests per-input-port pruning rules with targeted mask suites
// Emits JSON records to stdout

module gen_mcast_vectors;

parameter FLITWIDTH = 256;
parameter NOCXSIZE  = 4;
parameter NOCYSIZE  = 4;
parameter NOCZSIZE  = 4;
parameter MAX_CORE_NUM = 64;

reg clk;
reg rst_n;
reg [FLITWIDTH-1:0] i_data;
reg                  i_valid;
wire                 o_ready;
reg [5:0]            router_id;
reg [2:0]            i_port;
wire                 i_ready_wire;
wire [6:0]           o_dest;
wire [FLITWIDTH-1:0] o_data;
wire                 o_valid;

reg i_ready;
assign i_ready_wire = i_ready;

RC #(
    .flitwidth(FLITWIDTH),
    .NOCXSIZE(NOCXSIZE),
    .NOCYSIZE(NOCYSIZE),
    .NOCZSIZE(NOCZSIZE),
    .MAX_CORE_NUM(MAX_CORE_NUM)
) dut (
    .clk      (clk),
    .rst_n    (rst_n),
    .i_data   (i_data),
    .i_valid  (i_valid),
    .o_ready  (o_ready),
    .router_id(router_id),
    .i_port   (i_port),
    .i_ready  (i_ready_wire),
    .o_dest   (o_dest),
    .o_data   (o_data),
    .o_valid  (o_valid),
    .rc_idle  ()
);

initial clk = 0;
always #5 clk = ~clk;

function [FLITWIDTH-1:0] make_cast_flit;
    input [1:0] vc_id;
    input [63:0] mask;
    begin
        make_cast_flit = {FLITWIDTH{1'b0}};
        make_cast_flit[255:254] = vc_id;
        make_cast_flit[253:252] = 2'b01; // Cast mode
        make_cast_flit[251:188] = mask;
    end
endfunction

function [5:0] to_gid;
    input [1:0] x, y, z;
    begin
        to_gid = x * NOCZSIZE * NOCYSIZE + y * NOCZSIZE + z;
    end
endfunction

task send_and_capture;
    input [FLITWIDTH-1:0] data;
    output [6:0] dest;
    output [1:0] next_vc;
    integer timeout;
    begin
        // Reset before each vector to ensure clean pipeline state
        do_reset();

        // Set signals BETWEEN edges to avoid race with always_ff
        @(posedge clk);
        #1;
        i_data = data;
        i_valid = 1;
        @(posedge clk);
        // always_ff has now sampled i_valid=1 and i_data=data
        #1;
        i_valid = 0;
        i_data = 0;
        timeout = 0;
        while (!o_valid && timeout < 100) begin
            @(posedge clk);
            timeout = timeout + 1;
        end
        if (!o_valid) begin
            $display("ERROR: o_valid not asserted after 100 cycles");
            $finish;
        end
        dest = o_dest;
        next_vc = o_data[255:254];
        @(posedge clk);
    end
endtask

task do_reset;
    begin
        rst_n = 0;
        i_valid = 0;
        i_data = 0;
        i_ready = 1;
        @(posedge clk);
        @(posedge clk);
        rst_n = 1;
        @(posedge clk);
        @(posedge clk);
    end
endtask

integer sx, sy, sz, port_idx, mask_idx;
integer first;
reg [6:0] got_dest;
reg [1:0] got_vc;
reg [63:0] test_mask;

// Port names for JSON
reg [8*8-1:0] port_names [1:7];

// Test masks - designed to cover all pruning scenarios + constrained random
reg [63:0] test_masks [0:31];
integer num_masks;

// Fixed-seed LFSR for constrained-random mask generation
// 32-bit LFSR with taps at bits 31, 21, 1, 0 (maximal-length polynomial)
reg [31:0] lfsr;
function [31:0] lfsr_next;
    input [31:0] state;
    begin
        lfsr_next = {state[30:0], state[31] ^ state[21] ^ state[1] ^ state[0]};
    end
endfunction

initial begin
    port_names[1] = "local";
    port_names[2] = "east";
    port_names[3] = "west";
    port_names[4] = "north";
    port_names[5] = "south";
    port_names[6] = "up";
    port_names[7] = "down";

    i_ready = 1;
    i_valid = 0;
    i_data = 0;

    $display("[");
    first = 1;

    // Test from 4 representative routers: corner (0,0,0), center (2,2,2), edge (3,0,0), interior (1,1,1)
    for (integer ri = 0; ri < 4; ri = ri + 1) begin
        case (ri)
            0: begin sx = 0; sy = 0; sz = 0; end
            1: begin sx = 2; sy = 2; sz = 2; end
            2: begin sx = 3; sy = 0; sz = 0; end
            3: begin sx = 1; sy = 1; sz = 1; end
        endcase

        router_id = {sz[1:0], sy[1:0], sx[1:0]};

        // Build test masks relative to current router
        num_masks = 0;

        // Mask 0: all bits set (maximum coverage)
        test_masks[0] = 64'hFFFFFFFFFFFFFFFF;
        num_masks = num_masks + 1;

        // Mask 1: only self bit set (self-delivery test)
        test_masks[1] = 64'b0;
        test_masks[1][to_gid(sx[1:0], sy[1:0], sz[1:0])] = 1'b1;
        num_masks = num_masks + 1;

        // Mask 2: empty mask
        test_masks[2] = 64'b0;
        num_masks = num_masks + 1;

        // Mask 3: single east destination
        if (sx < 3) begin
            test_masks[num_masks] = 64'b0;
            test_masks[num_masks][to_gid(sx[1:0] + 2'd1, sy[1:0], sz[1:0])] = 1'b1;
            num_masks = num_masks + 1;
        end

        // Mask 4: single west destination
        if (sx > 0) begin
            test_masks[num_masks] = 64'b0;
            test_masks[num_masks][to_gid(sx[1:0] - 2'd1, sy[1:0], sz[1:0])] = 1'b1;
            num_masks = num_masks + 1;
        end

        // Mask 5: single north destination
        if (sy < 3) begin
            test_masks[num_masks] = 64'b0;
            test_masks[num_masks][to_gid(sx[1:0], sy[1:0] + 2'd1, sz[1:0])] = 1'b1;
            num_masks = num_masks + 1;
        end

        // Mask 6: single south destination
        if (sy > 0) begin
            test_masks[num_masks] = 64'b0;
            test_masks[num_masks][to_gid(sx[1:0], sy[1:0] - 2'd1, sz[1:0])] = 1'b1;
            num_masks = num_masks + 1;
        end

        // Mask 7: single up destination
        if (sz < 3) begin
            test_masks[num_masks] = 64'b0;
            test_masks[num_masks][to_gid(sx[1:0], sy[1:0], sz[1:0] + 2'd1)] = 1'b1;
            num_masks = num_masks + 1;
        end

        // Mask 8: single down destination
        if (sz > 0) begin
            test_masks[num_masks] = 64'b0;
            test_masks[num_masks][to_gid(sx[1:0], sy[1:0], sz[1:0] - 2'd1)] = 1'b1;
            num_masks = num_masks + 1;
        end

        // Mask 9: self + all 6 neighbors
        test_masks[num_masks] = 64'b0;
        test_masks[num_masks][to_gid(sx[1:0], sy[1:0], sz[1:0])] = 1'b1;
        if (sx < 3) test_masks[num_masks][to_gid(sx[1:0]+2'd1, sy[1:0], sz[1:0])] = 1'b1;
        if (sx > 0) test_masks[num_masks][to_gid(sx[1:0]-2'd1, sy[1:0], sz[1:0])] = 1'b1;
        if (sy < 3) test_masks[num_masks][to_gid(sx[1:0], sy[1:0]+2'd1, sz[1:0])] = 1'b1;
        if (sy > 0) test_masks[num_masks][to_gid(sx[1:0], sy[1:0]-2'd1, sz[1:0])] = 1'b1;
        if (sz < 3) test_masks[num_masks][to_gid(sx[1:0], sy[1:0], sz[1:0]+2'd1)] = 1'b1;
        if (sz > 0) test_masks[num_masks][to_gid(sx[1:0], sy[1:0], sz[1:0]-2'd1)] = 1'b1;
        num_masks = num_masks + 1;

        // Mask 10: constrained random - east+north quadrant
        test_masks[num_masks] = 64'b0;
        for (integer rx = sx+1; rx < NOCXSIZE; rx = rx + 1)
            for (integer ry = sy; ry < NOCYSIZE; ry = ry + 1)
                test_masks[num_masks][to_gid(rx[1:0], ry[1:0], sz[1:0])] = 1'b1;
        if (test_masks[num_masks] != 0) num_masks = num_masks + 1;

        // Masks 11-18: fixed-seed constrained-random masks
        // Seed is deterministic per-router: 0xDEAD0000 | router_gid
        lfsr = 32'hDEAD0000 | to_gid(sx[1:0], sy[1:0], sz[1:0]);
        for (integer rmi = 0; rmi < 8; rmi = rmi + 1) begin
            test_masks[num_masks] = 64'b0;
            // Generate random mask by iterating LFSR for each of 64 bits
            for (integer bi = 0; bi < 64; bi = bi + 1) begin
                lfsr = lfsr_next(lfsr);
                // ~25% bit density: set bit when top 2 LFSR bits are both 1
                if (lfsr[31] && lfsr[30])
                    test_masks[num_masks][bi] = 1'b1;
            end
            // Only add non-duplicate, non-empty masks
            if (test_masks[num_masks] != 0) begin
                num_masks = num_masks + 1;
            end else begin
                // If empty, advance LFSR and try to set at least one bit
                lfsr = lfsr_next(lfsr);
                test_masks[num_masks][lfsr[5:0]] = 1'b1;
                num_masks = num_masks + 1;
            end
        end

        // Test each mask with all 7 input ports
        for (port_idx = 1; port_idx <= 7; port_idx = port_idx + 1) begin
            i_port = port_idx[2:0];

            for (mask_idx = 0; mask_idx < num_masks; mask_idx = mask_idx + 1) begin
                test_mask = test_masks[mask_idx];

                send_and_capture(
                    make_cast_flit(2'd2, test_mask),
                    got_dest, got_vc
                );

                if (!first) $display(",");
                first = 0;
                $write("{\"routerCoord\":{\"x\":%0d,\"y\":%0d,\"z\":%0d},\"mode\":\"multicast\",\"dst\":{\"x\":0,\"y\":0,\"z\":0},\"mask\":\"%0h\",\"inputPort\":\"%0s\",\"curVC\":2,\"expectedDest\":%0d,\"expectedNextVC\":%0d}",
                    sx, sy, sz, test_mask, port_names[port_idx], got_dest, got_vc);
            end
        end
    end

    $display("\n]");
    $finish;
end

endmodule

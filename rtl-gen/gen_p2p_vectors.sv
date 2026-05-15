`timescale 1ns / 1ps

// Golden vector generator for P2P routing
// Sweeps all 64 routers × 64 destinations × 2 VCs (curVC=0,1)
// Emits JSON records to stdout

module gen_p2p_vectors;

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

function [FLITWIDTH-1:0] make_p2p_flit;
    input [1:0] vc_id;
    input [1:0] z_dest;
    input [1:0] y_dest;
    input [1:0] x_dest;
    begin
        make_p2p_flit = {FLITWIDTH{1'b0}};
        make_p2p_flit[255:254] = vc_id;
        make_p2p_flit[253:252] = 2'b00; // P2P mode
        make_p2p_flit[251:250] = z_dest;
        make_p2p_flit[249:248] = y_dest;
        make_p2p_flit[247:246] = x_dest;
    end
endfunction

task do_reset;
    begin
        rst_n = 0;
        i_valid = 0;
        i_data = 0;
        @(posedge clk);
        @(posedge clk);
        rst_n = 1;
        @(posedge clk);
        @(posedge clk);
    end
endtask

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
        // Wait for output to appear from FIFO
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

integer sx, sy, sz, dx, dy, dz, vc;
integer first;
reg [6:0] got_dest;
reg [1:0] got_vc;

initial begin
    rst_n = 0;
    i_valid = 0;
    i_data = 0;
    i_ready = 1;
    i_port = 3'd1; // local injection for all P2P vectors

    @(posedge clk);
    @(posedge clk);
    rst_n = 1;
    @(posedge clk);
    @(posedge clk);

    $display("[");
    first = 1;

    for (sx = 0; sx < NOCXSIZE; sx = sx + 1) begin
        for (sy = 0; sy < NOCYSIZE; sy = sy + 1) begin
            for (sz = 0; sz < NOCZSIZE; sz = sz + 1) begin
                router_id = {sz[1:0], sy[1:0], sx[1:0]};

                for (dx = 0; dx < NOCXSIZE; dx = dx + 1) begin
                    for (dy = 0; dy < NOCYSIZE; dy = dy + 1) begin
                        for (dz = 0; dz < NOCZSIZE; dz = dz + 1) begin
                            for (vc = 0; vc < 2; vc = vc + 1) begin
                                send_and_capture(
                                    make_p2p_flit(vc[1:0], dz[1:0], dy[1:0], dx[1:0]),
                                    got_dest, got_vc
                                );

                                if (!first) $display(",");
                                first = 0;
                                $write("{\"routerCoord\":{\"x\":%0d,\"y\":%0d,\"z\":%0d},\"mode\":\"p2p\",\"dst\":{\"x\":%0d,\"y\":%0d,\"z\":%0d},\"mask\":\"0\",\"inputPort\":\"local\",\"curVC\":%0d,\"expectedDest\":%0d,\"expectedNextVC\":%0d}",
                                    sx, sy, sz, dx, dy, dz, vc, got_dest, got_vc);
                            end
                        end
                    end
                end
            end
        end
    end

    $display("\n]");
    $finish;
end

endmodule
